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
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

import {
	app,
	BrowserWindow,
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
import { serveMedia } from './media.mjs'
import { shared } from './shared'
import { skinStore } from './skins.mjs'
import { libraryStore } from './store.mjs'
import { tagAudio } from './tags'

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
const root = app.getPath('userData'),
	cache = join(root, 'audio'),
	library = libraryStore(join(root, 'library.json'))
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
const actions = {
	titleContrast(dark) {
		if (process.platform === 'win32')
			main.setTitleBarOverlay(titleOverlay(dark))
	},
	...skinStore(join(root, 'skins'), fetch, nativeImage),
	shared,
	...catalog,
	match: (songs, job) =>
		catalog.match(songs, (data) => emit('match', { ...data, job })),
	login: signIn,
	async logout() {
		await biliSession().clearStorageData()
		emit('account')
	},
	load: () => library.load((message) => emit('warning', message)),
	save: library.save,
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
	async download(t, quality) {
		const target = cachePath(t)
		if (cached(target)) return
		const info = await stream(t, quality)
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
	app.on('before-quit', () => {
		quitting = true
	})
	app.whenReady().then(() => {
		mkdirSync(cache, { recursive: true })
		protocol.handle('bbmedia', media)
		for (const s of [session.defaultSession, biliSession()])
			s.setPermissionRequestHandler((_w, _p, callback) => callback(false))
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
		ipcMain.handle('player', (e, key, ...args) => {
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
			if (!fromMain(e) || !Object.hasOwn(actions, key)) throw Error('未知操作')
			return actions[key](...args)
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
