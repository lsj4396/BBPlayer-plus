import { randomUUID, createHash } from 'node:crypto'
import {
	createWriteStream,
	statSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
	rmSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

import {
	app,
	BrowserWindow,
	globalShortcut,
	dialog,
	ipcMain,
	nativeImage,
	net,
	protocol,
	session,
	Tray,
	Menu,
	shell,
} from 'electron'

import { site, biliSession, fetch, BILIBILI_WEB_USER_AGENT } from './bridge'
import { catalog, stream } from './catalog'
import { migrateData, readDataLocation } from './dataLocation.mjs'
import { serveMedia } from './media.mjs'
import { shared } from './shared'
import { skinStore } from './skins.mjs'
import { libraryStore } from './store.mjs'
import { tagAudio } from './tags'
import { updater } from './updater.mjs'

protocol.registerSchemesAsPrivileged([
	{
		scheme: 'bbmedia',
		privileges: {
			standard: true,
			secure: true,
			stream: true,
			supportFetchAPI: true,
			corsEnabled: true,
		},
	},
])
// 更名后沿用原用户目录，保留音乐库、B 站会话和已安装主题。
if (!app.commandLine.hasSwitch('user-data-dir')) {
	const legacy = join(app.getPath('appData'), 'BBPlayer Desktop')
	mkdirSync(legacy, { recursive: true })
	app.setPath('userData', legacy)
	app.setPath('sessionData', legacy)
}
const defaultDir = app.getPath('userData')
let root, cache, library
let migrating = false,
	activeWrites = 0,
	quitAfterMigration = false
const diskChanges = new Set(['download', 'remove', 'installSkin', 'removeSkin'])
const resources = new Map(),
	headers = { Referer: site, 'User-Agent': BILIBILI_WEB_USER_AGENT }
let main,
	login,
	overlay,
	tray,
	quitting = false
const emit = (key, value) => {
	if (main && !main.isDestroyed() && !main.webContents.isDestroyed())
		main.webContents.send('event', key, value)
}
function cachePath(t) {
	return join(
		cache,
		createHash('sha256')
			.update(t.bvid + ':' + (t.part || 1))
			.digest('hex') + '.m4a',
	)
}
function fromMain(e) {
	return (
		main &&
		!main.isDestroyed() &&
		e.sender === main.webContents &&
		e.senderFrame === main.webContents.mainFrame
	)
}
function cached(file) {
	const stat = statSync(file, { throwIfNoEntry: false })
	return stat?.isFile() && stat.size > 0
}
const prefs = {
	sandbox: true,
	contextIsolation: true,
	nodeIntegration: false,
	preload: join(__dirname, 'preload.cjs'),
	backgroundThrottling: false,
}
function localWindow(options, page) {
	const win = new BrowserWindow({
		...options,
		autoHideMenuBar: true,
		webPreferences: prefs,
	})
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	win.webContents.on('will-navigate', (e) => e.preventDefault())
	void win.loadFile(join(__dirname, page))
	return win
}
function signIn() {
	if (login && !login.isDestroyed()) {
		login.focus()
		return
	}
	login = new BrowserWindow({
		parent: main,
		width: 980,
		height: 700,
		autoHideMenuBar: true,
		webPreferences: {
			session: biliSession(),
			sandbox: true,
			nodeIntegration: false,
			contextIsolation: true,
		},
	})
	login.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
	login.webContents.on('will-navigate', (e, url) => {
		const u = new URL(url)
		if (u.protocol !== 'https:' || !u.hostname.endsWith('.bilibili.com'))
			e.preventDefault()
	})
	const changed = (_, cookie, cause, removed) => {
		if (!removed && cookie.name === 'SESSDATA' && !login.isDestroyed())
			login.close()
	}
	biliSession().cookies.on('changed', changed)
	login.on('closed', () => {
		biliSession().cookies.off('changed', changed)
		emit('account')
	})
	void login.loadURL('https://passport.bilibili.com/login')
}
async function media(request) {
	const item = resources.get(new URL(request.url).pathname.slice(1))
	if (!item) return new Response(null, { status: 404 })
	return serveMedia(request, item, globalThis.fetch, headers)
}
// 保留 Windows 原生窗口按钮，标题栏背景由页面主题绘制。
const titleOverlay = (dark) => ({
	color: '#00000000',
	symbolColor: dark ? '#f2f7fb' : '#192f38',
	height: 30,
})
function useDataDirectory(
	dir,
	store = libraryStore(join(dir, 'library.json')),
) {
	root = dir
	cache = join(dir, 'audio')
	library = store
	Object.assign(actions, skinStore(join(dir, 'skins'), fetch, nativeImage))
	for (const item of resources.values()) {
		if (item.file) item.file = join(cache, basename(item.file))
	}
}
function dataLocation() {
	return { root, defaultDir, migrating }
}
async function changeDataLocation(reset) {
	if (migrating) throw Error('正在迁移数据')
	const target = reset
		? defaultDir
		: (
				await dialog.showOpenDialog(main, {
					title: '选择新的数据保存位置',
					properties: ['openDirectory', 'createDirectory'],
				})
			).filePaths[0]
	if (!target || target === root) return dataLocation()

	const choice = await dialog.showMessageBox(main, {
		type: 'question',
		title: '切换数据保存位置',
		message: '迁移本机数据到以下目录？',
		detail:
			target +
			'\n\n校验通过后将移走原目录中的音乐库、音频、歌词、主题和备份。登录信息留在默认位置。迁移时请勿断开磁盘。',
		buttons: ['取消', '确认迁移'],
		defaultId: 0,
		cancelId: 0,
	})
	if (choice.response !== 1) return dataLocation()
	if (activeWrites || migrating)
		throw Error('正在下载或修改本地文件，请完成后重试')

	migrating = true
	emit('location', dataLocation())
	try {
		const result = await migrateData(defaultDir, root, target)
		if (!result) return dataLocation()
		useDataDirectory(result.root, result.library)
		if (result.retained.length)
			emit('warning', '切换成功，部分被占用的原文件仍留在旧目录')
	} finally {
		migrating = false
		emit('location', dataLocation())
		if (quitAfterMigration) app.quit()
	}
	return dataLocation()
}
let mini
let shortcuts = []
let miniState = {}
function registerKeys(keys) {
	if (
		!Array.isArray(keys) ||
		keys.length !== 3 ||
		keys.some(
			(key) =>
				key !== '' &&
				!/^(?:(?:Ctrl|Alt|Shift|Super)\+){1,3}(?:[A-Z0-9]|Space|Left|Right|Up|Down|F(?:[1-9]|1[0-2]))$/i.test(
					key,
				),
		)
	)
		throw Error('格式示例：Ctrl+Alt+P，请使用组合键')
	function apply(values) {
		globalShortcut.unregisterAll()
		values.forEach((key, i) => {
			if (key && !globalShortcut.register(key, () => emit('key', i)))
				throw Error('快捷键已被占用：' + key)
		})
	}
	try {
		apply(keys)
		shortcuts = keys
	} catch (error) {
		apply(shortcuts)
		throw error
	}
}
const marker = join(defaultDir, 'seen-release.txt')
const update = updater(
	app.getVersion(),
	join(defaultDir, 'updates'),
	(url, options) => net.fetch(url, options),
	(percent) => emit('updateProgress', percent),
	async (file) => {
		if (migrating || activeWrites) throw Error('正在写入数据，请稍后再安装')
		if (await shell.openPath(file))
			throw Error('无法启动安装程序，请检查系统权限')
		app.quit()
	},
)
const actions = {
	needsNotes: () => {
		try {
			return readFileSync(marker, 'utf8') !== app.getVersion()
		} catch {
			return true
		}
	},
	ackNotes: () => writeFileSync(marker, app.getVersion()),
	update,
	shortcuts: registerKeys,
	mini(state) {
		miniState = state
		if (mini) return mini.show()
		mini = localWindow(
			{
				width: 340,
				height: 112,
				frame: false,
				resizable: false,
				alwaysOnTop: true,
			},
			'mini.html',
		)
		mini.webContents.once('did-finish-load', () =>
			mini?.webContents.send('event', 'state', miniState),
		)
		mini.on('closed', () => {
			mini = null
			emit('miniClosed')
		})
	},
	miniState(state) {
		miniState = state
		mini?.webContents.send('event', 'state', state)
	},
	async diagnostics(events) {
		const result = await dialog.showSaveDialog(main, {
			defaultPath: 'BBPlayer-diagnostics.json',
			filters: [{ name: 'JSON', extensions: ['json'] }],
		})
		if (result.canceled) return false
		writeFileSync(
			result.filePath,
			JSON.stringify(
				{ version: app.getVersion(), platform: process.platform, events },
				null,
				2,
			),
		)
		return true
	},
	async cacheUsage(items) {
		return {
			images: await session.defaultSession.getCacheSize(),
			files: items.map((t) => {
				const stat = statSync(cachePath(t), { throwIfNoEntry: false })
				return { size: stat?.size || 0, date: stat?.mtimeMs || 0 }
			}),
		}
	},
	clearImages: () => session.defaultSession.clearCache(),

	dataLocation,
	changeDataLocation,
	titleContrast(dark) {
		if (process.platform === 'win32')
			main.setTitleBarOverlay(titleOverlay(dark))
	},
	shared,
	...catalog,
	login: signIn,
	async logout() {
		await biliSession().clearStorageData()
		emit('account')
	},
	load: () => library.load((message) => emit('warning', message)),
	save: (...args) => library.save(...args),
	async open(t, quality) {
		const file = cachePath(t)
		const local = cached(file)
		const item = local
			? { quality: '离线', resolved: t }
			: await stream(t, quality)
		const id = randomUUID()
		resources.set(id, local ? { file } : { urls: item.urls })
		if (resources.size > 12) resources.delete(resources.keys().next().value)
		return {
			src: 'bbmedia://audio/' + id,
			quality: item.quality,
			volume: item.volume,
			track: item.resolved,
		}
	},
	async download(t, quality, replacement) {
		const target = cachePath(t)
		if (cached(target)) return
		const info = await stream(
			replacement ? { ...t, bvid: replacement, cid: undefined, part: 1 } : t,
			quality,
		)
		const res = await net.fetch(info.url, { headers, credentials: 'omit' })
		if (
			res.status !== 200 ||
			!res.body ||
			/^(text\/|application\/(?:json|xml))/i.test(
				res.headers.get('content-type') || '',
			)
		) {
			await res.body?.cancel().catch(() => {})
			throw Error('缓存失败，音频响应无效 ' + res.status)
		}
		const tmp = target + '.' + randomUUID()
		try {
			await pipeline(res.body, createWriteStream(tmp))
			const size = statSync(tmp).size
			const expected = Number(res.headers.get('content-length'))
			if (
				!size ||
				(expected && !res.headers.get('content-encoding') && size !== expected)
			)
				throw Error('缓存文件不完整')
			renameSync(tmp, target)
		} finally {
			rmSync(tmp, { force: true })
		}
	},
	offline: (items) => items.filter((t) => cached(cachePath(t))),
	remove: (t) => rmSync(cachePath(t), { force: true }),
	async saveCover(t) {
		const src = new URL(t.cover, 'https://www.bilibili.com/')
		if (
			src.protocol !== 'https:' ||
			![
				'hdslb.com',
				'music.126.net',
				'gtimg.com',
				'gtimg.cn',
				'qq.com',
				'qpic.cn',
				'kugou.com',
				'kgimg.com',
			].some((domain) => src.hostname.endsWith('.' + domain)) ||
			src.port ||
			src.username ||
			src.password
		)
			throw Error('不支持的封面地址')
		const res = await fetch(src.href, {
			redirect: 'error',
			headers: { Referer: site },
		})
		if (!res.ok) throw Error('封面下载失败')
		const chunks = []
		let size = 0
		for await (const part of res.body) {
			size += part.length
			if (size > 16 * 1024 * 1024) throw Error('封面超过 16 MB')
			chunks.push(part)
		}
		const image = nativeImage.createFromBuffer(Buffer.concat(chunks))
		if (image.isEmpty()) throw Error('无法读取封面图片')
		const { filePath } = await dialog.showSaveDialog(main, {
			defaultPath: clean(t.title) + '.png',
			filters: [{ name: 'PNG 图片', extensions: ['png'] }],
		})
		if (filePath) writeFileSync(filePath, image.toPNG())
	},
	async export(t, lyrics) {
		const { filePath } = await dialog.showSaveDialog(main, {
			defaultPath: clean(t.title) + '.m4a',
			filters: [{ name: 'M4A 音频', extensions: ['m4a'] }],
		})
		if (filePath) await tagAudio(cachePath(t), filePath, t, lyrics)
	},
	async write(name, text) {
		const { filePath } = await dialog.showSaveDialog(main, {
			defaultPath: clean(name),
		})
		if (filePath) writeFileSync(filePath, String(text))
	},
	async read() {
		const { filePaths } = await dialog.showOpenDialog(main, {
			filters: [
				{
					name: '桌面备份、歌单和歌词',
					extensions: ['json', 'bak', 'lrc', 'spl', 'txt'],
				},
			],
		})
		if (filePaths[0])
			return readFileSync(filePaths[0], 'utf8').replace(/^\uFEFF/, '')
	},
	async dav(url, user, password, data) {
		const target = new URL(url)
		if (target.protocol !== 'https:') throw Error('WebDAV 需要 HTTPS 文件地址')
		const res = await fetch(target, {
			redirect: 'error',
			method: data ? 'PUT' : 'GET',
			headers: {
				Authorization:
					'Basic ' + Buffer.from(user + ':' + password).toString('base64'),
				'Content-Type': 'application/json',
			},
			body: data,
		})
		if (!res.ok) throw Error('WebDAV 请求失败 ' + res.status)
		if (!data) return res.text()
	},
	project() {
		return shell.openExternal('https://github.com/lsj4396/BBPlayer-plus')
	},
	space(id) {
		if (/^[1-9]\d{0,19}$/.test(String(id)))
			return shell.openExternal(
				'https://space.bilibili.com/' + id + '/upload/video',
			)
	},
	original(t) {
		if (/^BV[\da-zA-Z]{10}$/.test(t.bvid))
			return shell.openExternal(
				site + 'video/' + t.bvid + '?p=' + (Number(t.part) || 1),
			)
	},
	float(show) {
		if (!show) {
			overlay?.close()
			return
		}
		if (overlay) return
		overlay = localWindow(
			{
				width: 740,
				height: 110,
				minWidth: 250,
				minHeight: 60,
				frame: false,
				transparent: true,
				alwaysOnTop: true,
				skipTaskbar: true,
			},
			'lyrics.html',
		)
		overlay.on('closed', () => {
			overlay = null
			emit('floatClosed')
		})
	},
	line: (line) => {
		overlay?.webContents.send('event', 'line', String(line))
	},
	folder: () => shell.openPath(root),
}
function clean(name) {
	return name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 130)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
	app.on('second-instance', () => {
		main?.show()
		main?.focus()
	})
	app.on('will-quit', () => globalShortcut.unregisterAll())
	app.on('before-quit', (event) => {
		if (migrating) {
			event.preventDefault()
			quitAfterMigration = true
			return
		}
		quitting = true
	})
	app.whenReady().then(() => {
		for (;;) {
			try {
				useDataDirectory(readDataLocation(defaultDir))
				mkdirSync(cache, { recursive: true })
				break
			} catch (error) {
				const choice = dialog.showMessageBoxSync({
					type: 'error',
					title: '无法打开 BBPlayer 数据目录',
					message: '请重新连接数据磁盘或检查目录权限，再重试。',
					detail: error.message,
					buttons: ['重试', '退出'],
					cancelId: 1,
				})
				if (choice !== 0) return app.quit()
			}
		}
		protocol.handle('bbmedia', media)
		for (const s of [session.defaultSession, biliSession()])
			s.setPermissionRequestHandler((contents, permission, callback) => {
				// 只允许 Windows 本地播放页进入全屏，登录窗口及其他权限维持原限制。
				callback(
					process.platform === 'win32' &&
						permission === 'fullscreen' &&
						!!main &&
						!main.isDestroyed() &&
						contents === main.webContents,
				)
			})
		// 退出时等待最后一次写盘，避免渲染进程销毁后丢失防抖窗口内的修改。
		ipcMain.on('flush-library', (e, data) => {
			try {
				if (!fromMain(e)) throw Error('未知窗口')
				library.save(data)
				e.returnValue = true
			} catch (error) {
				e.returnValue = false
				if (fromMain(e)) dialog.showErrorBox('音乐库未能保存', error.message)
			}
		})
		ipcMain.handle('player', async (e, key, ...args) => {
			if (
				overlay &&
				e.sender === overlay.webContents &&
				e.senderFrame === overlay.webContents.mainFrame &&
				key === 'lockLyrics' &&
				typeof args[0] === 'boolean'
			) {
				overlay.setMovable(!args[0])
				overlay.setResizable(!args[0])
				return
			}
			if (
				mini &&
				e.sender === mini.webContents &&
				e.senderFrame === mini.webContents.mainFrame &&
				key === 'miniControl'
			) {
				const [op] = args
				if ([0, 1, 2].includes(op)) emit('key', op)
				if (op === 'pin') {
					mini.setAlwaysOnTop(!mini.isAlwaysOnTop())
					return mini.isAlwaysOnTop()
				}
				if (op === 'main') main.show()
				if (op === 'close') mini.close()
				return
			}
			if (!fromMain(e) || !Object.hasOwn(actions, key)) throw Error('未知操作')
			if (!diskChanges.has(key)) return actions[key](...args)
			if (migrating) throw Error('正在迁移数据，请稍后重试')
			activeWrites++
			try {
				return await actions[key](...args)
			} finally {
				activeWrites--
			}
		})
		const icon = join(__dirname, 'icon.png')
		main = localWindow(
			{
				width: 1240,
				height: 820,
				minWidth: 890,
				minHeight: 625,
				icon,
				title: 'BBPlayer',
				...(process.platform === 'win32' && {
					titleBarStyle: 'hidden',
					titleBarOverlay: titleOverlay(false),
				}),
			},
			'index.html',
		)
		tray = new Tray(icon)
		tray.setToolTip('BBPlayer')
		tray.on('click', () => main.show())
		tray.setContextMenu(
			Menu.buildFromTemplate([
				{ label: '显示 BBPlayer', click: () => main.show() },
				...['上一首', '播放 / 暂停', '下一首'].map((label, i) => ({
					label,
					click: () => emit('key', i),
				})),
				{ label: '退出', click: () => app.quit() },
			]),
		)
		main.on('close', (e) => {
			if (!quitting) {
				e.preventDefault()
				main.hide()
			}
		})
	})
}
