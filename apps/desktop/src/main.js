import { randomUUID, createHash } from 'node:crypto'
import {
	createWriteStream,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
	rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'

import {
	app,
	BrowserWindow,
	dialog,
	ipcMain,
	net,
	protocol,
	session,
	Tray,
	Menu,
	shell,
} from 'electron'

import { site, biliSession, fetch, BILIBILI_WEB_USER_AGENT } from './bridge'
import { catalog, stream } from './catalog'
import { shared } from './shared'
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
const root = app.getPath('userData'),
	cache = join(root, 'audio'),
	library = join(root, 'library.json')
const resources = new Map(),
	headers = { Referer: site, 'User-Agent': BILIBILI_WEB_USER_AGENT }
let main,
	login,
	overlay,
	tray,
	quitting = false
const emit = (key, value) => {
	if (!main?.isDestroyed()) main.webContents.send('event', key, value)
}
function cachePath(t) {
	return join(
		cache,
		createHash('sha256')
			.update(t.bvid + ':' + (t.part || 1))
			.digest('hex') + '.m4a',
	)
}
function save(file, value) {
	const tmp = file + '.tmp'
	writeFileSync(tmp, JSON.stringify(value))
	renameSync(tmp, file)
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
	const range = request.headers.get('range')
	const extra = range ? { Range: range } : {}
	const res = await net.fetch(item.url, {
		headers: item.local ? extra : { ...headers, ...extra },
		credentials: 'omit',
		signal: request.signal,
	})
	const h = new Headers(res.headers)
	h.set('Access-Control-Allow-Origin', '*')
	h.set('Content-Type', 'audio/mp4')
	return new Response(res.body, { status: res.status, headers: h })
}
const actions = {
	shared,
	...catalog,
	match: (songs) => catalog.match(songs, (data) => emit('match', data)),
	login: signIn,
	async logout() {
		await biliSession().clearStorageData()
		emit('account')
	},
	load: () =>
		existsSync(library) ? JSON.parse(readFileSync(library, 'utf8')) : null,
	save: (data) => save(library, data),
	async open(t, quality) {
		const file = cachePath(t)
		const local = existsSync(file)
		const item = local
			? { url: pathToFileURL(file).href, quality: '离线', resolved: t }
			: await stream(t, quality)
		const id = randomUUID()
		resources.set(id, { url: item.url, local })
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
		if (existsSync(target)) return
		const info = await stream(t, quality)
		const res = await net.fetch(info.url, { headers, credentials: 'omit' })
		if (!res.ok || !res.body) throw Error('缓存失败 ' + res.status)
		const tmp = target + '.' + randomUUID()
		try {
			await pipeline(res.body, createWriteStream(tmp))
			renameSync(tmp, target)
		} finally {
			rmSync(tmp, { force: true })
		}
	},
	offline: (items) => items.filter((t) => existsSync(cachePath(t))),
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
					extensions: ['json', 'lrc', 'spl', 'txt'],
				},
			],
		})
		if (filePaths[0]) return readFileSync(filePaths[0], 'utf8')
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
		ipcMain.handle('player', (e, key, ...args) => {
			if (e.sender === overlay?.webContents && key === 'float' && !args[0])
				return actions.float(false)
			if (
				e.sender !== main.webContents ||
				e.senderFrame !== main.webContents.mainFrame ||
				!Object.hasOwn(actions, key)
			)
				throw Error('未知操作')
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
