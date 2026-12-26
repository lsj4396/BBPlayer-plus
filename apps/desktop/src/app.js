import { importTitle } from '@/lib/utils/importTitle'
import { rankMusic, chartNote } from '@/lib/utils/musicRank'

import { parseAndMergeLyrics } from '../../../packages/splash/src/index'

const $ = (id) => document.getElementById(id)
const { call, onEvent } = window.player
const dialog = document.querySelector('dialog')
const esc = (s) =>
	String(s ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;')
const time = (s) =>
	Math.floor((s || 0) / 60) +
	':' +
	String(Math.floor((s || 0) % 60)).padStart(2, '0')
const compact = (n) => (n >= 10000 ? (n / 10000).toFixed(1) + '万' : n || 0)
const key = (t) => t.bvid + ':' + (t.part || 1)
const unique = (items) =>
	Array.from(new Map(items.map((t) => [key(t), t])).values())
const art = (t) =>
	t?.cover
		? '<img loading="lazy" referrerpolicy="no-referrer" src="' +
			esc(t.cover) +
			'">'
		: '<div class="placeholder">♫</div>'
const input = (label, name, value = '', type = 'text') =>
	'<label>' +
	label +
	'<input name="' +
	name +
	'" type="' +
	type +
	'" value="' +
	esc(value) +
	'"></label>'
const select = (label, name, options, value) =>
	'<label>' +
	label +
	'<select name="' +
	name +
	'">' +
	Object.entries(options)
		.map(
			([id, text]) =>
				'<option value="' +
				esc(id) +
				'" ' +
				(String(value) === id ? 'selected' : '') +
				'>' +
				esc(text) +
				'</option>',
		)
		.join('') +
	'</select></label>'
let timer
function toast(text) {
	$('toast').textContent = String(text?.message || text).replace(
		/^Error invoking remote method 'player': Error: /,
		'',
	)
	$('toast').hidden = false
	clearTimeout(timer)
	timer = setTimeout(() => ($('toast').hidden = true), 4200)
}
window.onunhandledrejection = (e) => {
	toast(e.reason)
	e.preventDefault()
}
function ask(title, html) {
	$('heading').textContent = title
	$('fields').innerHTML = html
	dialog.returnValue = ''
	dialog.showModal()
	$('dismiss').onclick = () => dialog.close()
	$('modal').onsubmit = (e) => {
		e.preventDefault()
		dialog.close('ok')
	}
	return new Promise(
		(done) =>
			(dialog.onclose = () =>
				done(
					dialog.returnValue === 'ok'
						? Object.fromEntries(new FormData($('modal')))
						: null,
				)),
	)
}
const button = (text, handler, cls = '') => {
	const b = document.createElement('button')
	b.textContent = text
	b.className = cls
	b.onclick = handler
	return b
}
function tools(target, ...children) {
	const div = document.createElement('div')
	div.className = 'tools'
	div.append(...children)
	target.append(div)
	return div
}
const bands = [60, 170, 310, 600, 1000, 3000, 6000, 12000]
const sources = {
	auto: '自动',
	netease: '网易云音乐',
	qqmusic: 'QQ 音乐',
	kugou: '酷狗',
}
let db = {
	version: 1,
	lists: [{ name: '我喜欢', items: [] }],
	history: [],
	lyrics: {},
	offset: {},
	position: {},
	queue: [],
	downloads: [],
	index: 0,
	volume: 0.7,
	rate: 1,
	quality: '30280',
	eq: bands.map(() => 0),
	source: 'auto',
	mode: 0,
	dark: matchMedia('(prefers-color-scheme:dark)').matches,
	normalize: true,
}
let user,
	viewId = 0,
	currentList,
	visible = [],
	chart,
	session,
	pane = '歌词',
	paneId = 0,
	floating = false,
	sleep,
	saveTimer
const save = () => {
	clearTimeout(saveTimer)
	saveTimer = setTimeout(() => call('save', db), 180)
}
const view = $('view')
function page(title) {
	viewId++
	currentList = null
	visible = []
	view.replaceChildren()
	const h = document.createElement('h1')
	h.textContent = title
	const actions = tools(view, h)
	view.scrollTop = 0
	return actions
}
function message(parent, text) {
	const p = document.createElement('p')
	p.textContent = text
	parent.append(p)
	return p
}
function nav() {
	$('nav').replaceChildren(
		...Object.entries({
			音乐库: home,
			热门歌曲榜: () => showChart(),
			'B 站收藏夹': () => browse('fav'),
			订阅合集: () => browse('subs'),
			稍后再看: () => browse('later'),
			'关注的 UP 主': () => browse('following'),
			离线音乐: downloads,
			共享歌单: () => share(),
			听歌记录: historyPage,
		}).map(([label, fn]) => button(label, fn)),
	)
	$('lists').replaceChildren(
		...db.lists.map((list) =>
			button(
				list.name,
				() => listPage(list),
				currentList === list ? 'active' : '',
			),
		),
	)
}
function home() {
	page('音乐库')
	const hero = document.createElement('section')
	hero.className = 'hero'
	hero.innerHTML =
		'<small>BBPLAYER　/　发现音乐</small><h1>热门歌曲榜</h1><div>来自 B 站音乐区，按播放、收藏、点赞和投币综合排序</div>'
	hero.append(button('查看榜单　→', () => showChart(), 'primary'))
	view.append(hero)
	tools(
		view,
		button('新建歌单', () => create()),
		button('导入外部歌单', startImport),
		button('恢复备份', restore),
	)
	for (const list of db.lists) {
		const el = document.createElement('div')
		el.className = 'row'
		el.innerHTML = art(list.items[0])
		el.append(
			button(
				list.name + '　·　' + list.items.length + ' 首',
				() => listPage(list),
				'grow',
			),
		)
		view.append(el)
	}
	nav()
}
async function create(items = [], name = '') {
	const data = await ask('新建歌单', input('歌单名称', 'name', name))
	if (!data?.name.trim()) return
	const list = { name: data.name.trim(), items: unique(items) }
	db.lists.push(list)
	save()
	listPage(list)
}
async function add(items) {
	const r = await ask(
		'添加到歌单',
		select(
			'目标歌单',
			'index',
			{ ...db.lists.map((l) => l.name), new: '＋ 新建歌单' },
			0,
		),
	)
	if (!r) return
	if (r.index === 'new') return create(items)
	const list = db.lists[r.index]
	const old = list.items.length
	const seen = new Set(list.items.map(key))
	list.items.push(...unique(items).filter((t) => !seen.has(key(t))))
	save()
	toast('已添加 ' + (list.items.length - old) + ' 首，自动跳过重复曲目')
	if (list === currentList) listPage(list)
}
function listPage(list) {
	const actions = page(list.name)
	currentList = list
	nav()
	actions.append(
		button('整理', async () => {
			const r = await ask(
				'整理歌单',
				input('名称', 'name', list.name) +
					select(
						'顺序',
						'order',
						{
							keep: '当前顺序，可拖动调整',
							title: '按歌名',
							artist: '按歌手',
							reverse: '倒序',
							remove: '删除这个歌单',
						},
						'keep',
					),
			)
			if (!r) return
			if (r.order === 'remove') {
				if (list === db.lists[0]) return toast('默认歌单不能删除')
				if (!(await ask('删除歌单？', esc(list.name)))) return
				db.lists.splice(db.lists.indexOf(list), 1)
				save()
				return home()
			}
			if (r.name.trim()) list.name = r.name.trim()
			if (r.order === 'reverse') list.items.reverse()
			if (['title', 'artist'].includes(r.order))
				list.items.sort((a, b) => a[r.order].localeCompare(b[r.order], 'zh-CN'))
			save()
			listPage(list)
		}),
		button('导出歌单', () =>
			call(
				'write',
				list.name + '.json',
				JSON.stringify({ name: list.name, items: list.items }),
			),
		),
		button('共享', () => share(list)),
		button('WebDAV', () =>
			remote(JSON.stringify({ name: list.name, items: list.items })),
		),
	)
	showRows(list.items, { list })
}
function showRows(items, options = {}) {
	visible = items
	const { list, offline, rank } = options
	if (!items.length) {
		message(view, '暂无曲目')
		return
	}
	const chosen = new Set()
	const batch = () =>
		chosen.size ? items.filter((_, i) => chosen.has(i)) : items
	const actions = tools(
		view,
		button('播放全部', () => playSet(batch()), 'primary'),
		button('加入歌单', () => add(batch())),
		button('缓存', () => download(batch())),
		button('加入队列', () => {
			db.queue.push(...batch())
			save()
			toast('已加入队列')
		}),
	)
	if (user) actions.append(button('同步收藏', () => favorite(batch())))
	if (list)
		actions.append(
			button('移除选中', async () => {
				if (!chosen.size || !(await ask('移除选中曲目？', chosen.size + ' 首')))
					return
				list.items = items.filter((_, i) => !chosen.has(i))
				save()
				listPage(list)
			}),
		)
	items.forEach((t, i) => {
		const el = document.createElement('div')
		el.className = 'row'
		const stat = rank
			? ' · ' +
				compact(t.stat.view) +
				' 播放 · ' +
				compact(t.stat.favorite) +
				' 收藏'
			: ''
		el.innerHTML =
			'<input type="checkbox" aria-label="选择第 ' +
			(i + 1) +
			' 首"><small>' +
			String(i + 1).padStart(2, '0') +
			'</small>' +
			art(t) +
			'<button class="grow"><b>' +
			esc(t.title) +
			'</b><small>' +
			esc(t.artist + (rank ? ' · ' + (t.tname || '音乐') : '') + stat) +
			'</small></button><small>' +
			(rank ? t.score.toFixed(1) + ' 分' : time(t.duration)) +
			'</small>'
		el.querySelector('input').onchange = (e) => {
			if (e.target.checked) chosen.add(i)
			else chosen.delete(i)
			actions.firstChild.textContent = chosen.size
				? '播放选中 ' + chosen.size
				: '播放全部'
		}
		const title = el.querySelector('button')
		title.title = [t.title, t.videoTitle, t.artist, stat]
			.filter(Boolean)
			.join(' · ')
		title.onclick = () => playSet(items, i)
		el.append(button('···', () => trackMenu(t, i, items, options)))
		if (offline)
			el.append(button('导出', () => call('export', t, db.lyrics[key(t)]?.lrc)))
		if (list) {
			el.draggable = true
			el.ondragstart = (e) =>
				e.dataTransfer.setData('application/x-track', String(i))
			el.ondragover = (e) => e.preventDefault()
			el.ondrop = (e) => {
				e.preventDefault()
				const from = e.dataTransfer.getData('application/x-track')
				if (!from) return
				items.splice(i, 0, items.splice(Number(from), 1)[0])
				save()
				listPage(list)
			}
		}
		view.append(el)
	})
}
async function trackMenu(t, i, items, { list, offline, queue }) {
	const options = {
		next: '下一首播放',
		add: '加入歌单',
		cache: '缓存到本机',
		open: '打开 B 站视频',
		parts: '查看分 P',
		like: '在 B 站点赞',
		unlike: '取消 B 站点赞',
	}
	if (t.mid) options.up = '查看 UP 主投稿'
	if (list) {
		options.edit = '修改曲目信息'
		options.delete = '从歌单移除'
	}
	if (queue) options.remove = '从队列移除'
	if (offline) options.erase = '删除本机缓存'
	const r = await ask(
		t.title,
		'<p>' +
			esc(t.videoTitle || t.bvid) +
			'</p>' +
			select('操作', 'action', options, 'next'),
	)
	if (!r) return
	switch (r.action) {
		case 'add':
			return add([t])
		case 'cache':
			return download([t])
		case 'open':
			return call('original', t)
		case 'parts':
			return search(t.bvid)
		case 'up':
			return browse('up', t.mid)
		case 'like':
		case 'unlike':
			await call('like', t.bvid, r.action === 'like')
			return toast('已更新')
		case 'erase':
			await call('remove', t)
			return downloads()
		case 'next':
			db.queue.splice(db.index + 1, 0, t)
			save()
			return toast('已添加到下一首')
		case 'remove':
			db.queue.splice(i, 1)
			if (i < db.index) db.index--
			if (i === db.index && current === t) audio.pause()
			save()
			return queuePage()
		case 'delete':
			items.splice(i, 1)
			break
		case 'edit': {
			const d = await ask(
				'修改曲目信息',
				input('歌名', 'title', t.title) + input('歌手', 'artist', t.artist),
			)
			if (d?.title.trim()) Object.assign(t, d)
			break
		}
	}
	save()
	listPage(list)
}
async function favorite(items) {
	const folders = await call('browse', 'fav', user.mid)
	if (!folders.length) return toast('暂无可用收藏夹')
	const r = await ask(
		'将 ' + items.length + ' 首添加到 B 站收藏夹',
		select(
			'收藏夹',
			'folder',
			Object.fromEntries(folders.map((f) => [f.id, f.title])),
		),
	)
	if (!r) return
	for (const item of items) await call('favorite', item.bvid, r.folder)
	toast('收藏完成')
}
async function showChart(days = 7, refresh = false) {
	const bar = page('热门歌曲榜'),
		id = viewId
	for (const d of [7, 30])
		bar.append(
			button('近 ' + d + ' 天', () => showChart(d), days === d ? 'active' : ''),
		)
	bar.append(button('刷新', () => showChart(days, true)))
	message(view, chartNote)
	const label = message(view, '正在读取音乐区榜单…')
	try {
		chart = await call('chart', chart, refresh)
		if (viewId !== id) return
		localStorage.setItem('chart', JSON.stringify(chart))
		label.textContent =
			(chart.stale ? '刷新失败，显示缓存 · ' : '更新于 ') +
			new Date(chart.updated).toLocaleString()
		showRows(rankMusic(chart.items, days), { rank: true })
	} catch (err) {
		label.textContent = '暂时无法读取榜单，请稍后刷新。'
		toast(err)
	}
}
async function search(q, n = 1) {
	const bar = page('搜索结果'),
		id = viewId
	$('keyword').value = q
	const items = await call('search', q, n)
	if (id !== viewId) return
	if (n > 1) bar.append(button('上一页', () => search(q, n - 1)))
	if (items.length && !/BV[\w]{10}|b23.tv|^av\d+/i.test(q))
		bar.append(button('下一页', () => search(q, n + 1)))
	showRows(items)
}
async function browse(kind, id = user?.mid, n = 1, title) {
	if (!id) return toast('请先登录 B 站')
	const bar = page(
			title ||
				{
					fav: 'B 站收藏夹',
					subs: '订阅合集',
					following: '我的关注',
					later: '稍后再看',
					up: 'UP 主投稿',
				}[kind] ||
				'视频列表',
		),
		v = viewId
	const result = await call('browse', kind, id, n)
	if (v !== viewId) return
	if (n > 1) bar.append(button('上一页', () => browse(kind, id, n - 1, title)))
	if (result.length && !['fav', 'later'].includes(kind))
		bar.append(button('下一页', () => browse(kind, id, n + 1, title)))
	if (!result[0]?.kind) return showRows(result)
	for (const item of result)
		view.append(
			button(
				item.title,
				() => browse(item.kind, item.id, 1, item.title),
				'row',
			),
		)
}
let cancelCache = false
async function download(items) {
	cancelCache = false
	let failed = 0
	for (const [i, t] of items.entries()) {
		if (cancelCache) break
		toast('正在缓存 ' + (i + 1) + ' / ' + items.length)
		try {
			await call('download', t, db.quality)
			db.downloads = unique([...db.downloads, t])
			save()
		} catch (err) {
			failed++
			toast(err)
		}
	}
	toast((cancelCache ? '已停止' : '缓存完成') + '，失败 ' + failed + ' 首')
}
async function downloads() {
	const bar = page('离线音乐'),
		id = viewId
	bar.append(
		button('停止批量缓存', () => {
			cancelCache = true
		}),
	)
	db.downloads = await call('offline', db.downloads)
	save()
	if (id === viewId) showRows(db.downloads, { offline: true })
}
function historyPage() {
	const bar = page('听歌记录')
	bar.append(
		button('清空记录', async () => {
			if (await ask('清空本机听歌记录？', '')) {
				db.history = []
				save()
				historyPage()
			}
		}),
	)
	const count = new Map(),
		days = new Map()
	let seconds = 0
	for (const r of db.history) {
		seconds += r.seconds
		count.set(key(r.t), (count.get(key(r.t)) || 0) + 1)
		const day = new Date(r.date).toLocaleDateString()
		days.set(day, (days.get(day) || 0) + r.seconds)
	}
	const el = document.createElement('div')
	el.innerHTML =
		'<div class="stats"><strong>' +
		Math.round(seconds / 60) +
		' 分钟</strong>' +
		count.size +
		' 首 · ' +
		db.history.length +
		' 次播放 · ' +
		days.size +
		' 天</div><div class="heat"></div>'
	for (let i = 89; i >= 0; i--) {
		const date = new Date(Date.now() - 86400000 * i).toLocaleDateString(),
			s = days.get(date) || 0
		const dot = document.createElement('i')
		dot.title = date + ' · ' + Math.round(s / 60) + ' 分钟'
		dot.style.opacity = 0.09 + Math.min(0.91, s / 3600)
		el.lastChild.append(dot)
	}
	view.append(el)
	const tracks = unique(db.history.map((r) => r.t))
	bar.append(
		button('播放排行', () => {
			page('播放排行')
			showRows(
				tracks
					.sort((a, b) => count.get(key(b)) - count.get(key(a)))
					.map((t) => ({
						...t,
						artist: t.artist + ' · ' + count.get(key(t)) + ' 次',
					})),
			)
		}),
	)
	showRows(tracks.reverse())
}
function queuePage() {
	page('播放队列').append(button('另存为歌单', () => create(db.queue)))
	showRows(db.queue, { queue: true })
}
async function startImport() {
	if (session) return review()
	const r = await ask(
		'导入外部歌单',
		input('网易云音乐或 QQ 音乐歌单链接', 'link'),
	)
	if (!r?.link) return
	const { playlist, tracks } = await call('playlist', r.link)
	session = { playlist, tracks, matches: [], running: false, manual: new Set() }
	review()
	await matchAll()
}
async function matchAll() {
	const s = session
	s.running = true
	review()
	try {
		await call('match', s.tracks)
	} finally {
		s.running = false
		if (s === session && s.page === viewId) review()
	}
}
function review() {
	const s = session,
		bar = page(s.playlist.title)
	s.page = viewId
	bar.append(
		button(s.running ? '暂停匹配' : '重新匹配', () =>
			s.running ? call('cancel') : matchAll(),
		),
		button('放弃', async () => {
			if (!(await ask('放弃本次导入？', ''))) return
			await call('cancel')
			session = null
			home()
		}),
	)
	const count = s.matches.filter(Boolean).length
	const saveBtn = button(
		'保存已匹配曲目',
		async () => {
			const items = unique(s.matches.filter(Boolean))
			if (!items.length) return toast('请先匹配歌曲')
			if (
				!(await ask(
					'保存到本地歌单',
					items.length + ' 首，未匹配和重复项将跳过',
				))
			)
				return
			await call('cancel')
			const list = { name: s.playlist.title, items }
			db.lists.push(list)
			session = null
			save()
			listPage(list)
		},
		'primary',
	)
	bar.append(saveBtn)
	s.status = message(
		view,
		'已匹配 ' + count + ' / ' + s.tracks.length + ' · 保存时保留左侧原歌名',
	)
	s.nodes = s.tracks.map((song, i) => {
		const el = document.createElement('div')
		el.className = 'row'
		el.innerHTML =
			'<div class="grow"><b>' +
			esc(song.title) +
			'</b><small>' +
			esc(song.artists.join(' / ')) +
			'</small></div><small class="grow"></small>'
		const label = el.lastChild
		label.textContent =
			s.matches[i]?.videoTitle ||
			(s.matches[i] === null ? '未匹配' : '等待匹配')
		el.append(
			button('选择视频', async () => {
				const q = await ask(
					'手动匹配',
					input(
						'关键词或 BV 号',
						'q',
						song.title + ' ' + song.artists.join(' '),
					),
				)
				if (!q?.q) return
				const items = await call('search', q.q)
				const pick = await ask(
					song.title,
					select('对应视频', 'i', {
						...items.map((t) => t.title + ' · ' + time(t.duration)),
						skip: '跳过此曲',
					}),
				)
				if (!pick) return
				const v = items[pick.i]
				s.manual.add(i)
				s.matches[i] = v
					? {
							...v,
							...importTitle(song.title, v.title),
							artist: song.artists.join(' / ') || v.artist,
							album: song.album,
							cover: song.coverUrl || v.cover,
						}
					: null
				if (s.page === viewId) review()
			}),
		)
		view.append(el)
		return label
	})
}
let current,
	audio = new Audio(),
	context,
	analyser,
	filters = [],
	volumeNode,
	normalizeNode,
	record,
	requestId = 0,
	lines = [],
	lastLine = -1,
	subtitle = false
function setup() {
	if (context) return
	context = new AudioContext()
	audio.crossOrigin = 'anonymous'
	let out = context.createMediaElementSource(audio)
	for (const frequency of bands) {
		const f = context.createBiquadFilter()
		f.type = 'peaking'
		f.frequency.value = frequency
		f.Q.value = 1
		out.connect(f)
		out = f
		filters.push(f)
	}
	normalizeNode = context.createGain()
	analyser = context.createAnalyser()
	analyser.fftSize = 128
	volumeNode = context.createGain()
	out
		.connect(normalizeNode)
		.connect(analyser)
		.connect(volumeNode)
		.connect(context.destination)
	applySound()
	const data = new Uint8Array(analyser.frequencyBinCount)
	function spectrum() {
		requestAnimationFrame(spectrum)
		if (audio.paused || document.hidden) return
		const c = $('spectrum')
		if (!c) return
		const g = c.getContext('2d')
		analyser.getByteFrequencyData(data)
		g.clearRect(0, 0, c.width, c.height)
		g.fillStyle = getComputedStyle(document.body).getPropertyValue('--accent')
		data.forEach((v, i) => g.fillRect(i * 5, 40 - v / 7, 3, v / 7))
	}
	spectrum()
}
function applySound() {
	document.body.classList.toggle('dark', db.dark)
	$('volume').value = db.volume
	$('rate').value = db.rate
	audio.playbackRate = db.rate
	$('mode').textContent = ['顺序', '列表循环', '单曲循环', '随机'][db.mode]
	if (!context) return
	filters.forEach((f, i) => (f.gain.value = db.eq[i]))
	volumeNode.gain.value = db.volume
	normalizeNode.gain.value = db.normalize ? gain : 1
}
let gain = 1
function playSet(items, i = 0) {
	if (!items.length) return
	db.queue = items.slice()
	return play(i)
}
async function play(i, resume = false, auto = true) {
	if (!db.queue.length) return toast('请先选择曲目')
	const id = ++requestId
	setup()
	if (auto) void context.resume()
	audio.pause()
	audio.removeAttribute('src')
	audio.load()
	record = null
	gain = 1
	db.index = (i + db.queue.length) % db.queue.length
	const t = db.queue[db.index]
	current = t
	save()
	lines = []
	lastLine = -1
	$('mini').innerHTML =
		art(t) +
		'<div class="grow"><b>' +
		esc(t.title) +
		'</b><small>' +
		esc(t.artist) +
		'</small></div>'
	$('now').innerHTML =
		art(t) +
		'<h3>' +
		esc(t.title) +
		'</h3><small id="detail">' +
		esc(t.artist) +
		'</small><canvas id="spectrum" width="320" height="40"></canvas>'
	void panel(pane)
	const res = await call('open', t, db.quality)
	if (requestId !== id) return
	Object.assign(t, res.track)
	$('detail').textContent = t.artist + ' · ' + res.quality
	if (Number.isFinite(res.volume?.measured_i))
		gain = Math.min(2, 10 ** ((-14 - res.volume.measured_i) / 20))
	audio.src = res.src
	applySound()
	const position = resume || pane === '播客' ? db.position[key(t)] : 0
	audio.onloadedmetadata = () => {
		if (position > 0 && position < audio.duration - 1)
			audio.currentTime = position
	}
	navigator.mediaSession.metadata = new MediaMetadata({
		title: t.title,
		artist: t.artist,
		album: t.album || '',
	})
	if (auto) await audio.play()
}
function step(dir, ended = false) {
	if (ended && db.mode === 0 && db.index === db.queue.length - 1) return
	const i =
		db.mode === 3 && db.queue.length > 1
			? db.index + 1 + Math.floor(Math.random() * (db.queue.length - 1))
			: db.index + (ended && db.mode === 2 ? 0 : dir)
	return play(i)
}
async function toggle() {
	if (!current || audio.error || !audio.src) return play(db.index, true)
	if (audio.paused) {
		await context.resume()
		await audio.play()
	} else audio.pause()
}
audio.onplay = () => {
	$('play').textContent = 'Ⅱ'
}
audio.onpause = () => {
	$('play').textContent = '▶'
	save()
}
audio.onended = () => {
	delete db.position[key(current)]
	save()
	void step(1, true)
}
audio.onerror = () => {
	if (audio.src) toast('音频暂时不可用，点击播放重试')
}
audio.ontimeupdate = () => {
	const sec = audio.currentTime
	$('at').textContent = time(sec)
	$('seek').value = sec
	$('end').textContent = time(audio.duration)
	$('seek').max = audio.duration || 1
	if (!audio.paused && current) db.position[key(current)] = sec
}
setInterval(() => {
	if (!current || audio.paused) return
	if (!record) {
		record = { t: current, date: Date.now(), seconds: 0 }
		db.history.push(record)
	}
	record.seconds++
	if (record.seconds % 5 === 0) save()
}, 1000)
function syncLine() {
	const ms =
		audio.currentTime * 1000 - (subtitle ? 0 : db.offset[key(current)] || 0)
	const i = lines.findLastIndex((l) => l.startTime <= ms)
	const line = lines[i],
		node = $('lyric' + i)
	if (lastLine !== i) {
		$('lyric' + lastLine)?.classList.remove('active')
		lastLine = i
		if (node) {
			node.classList.add('active')
			node.scrollIntoView({ block: 'center', behavior: 'smooth' })
		}
	}
	if (node && line?.isDynamic)
		Array.from(node.querySelectorAll('span')).forEach((span, j) => {
			const part = line.spans[j]
			span.style.setProperty(
				'--progress',
				Math.max(
					0,
					Math.min(100, (100 * (ms - part.startTime)) / (part.duration || 1)),
				) + '%',
			)
		})
	if (floating)
		void call(
			'line',
			line
				? [line.content, line.translation].filter(Boolean).join('\n')
				: current.title,
		)
}
setInterval(() => {
	if (current && (lines.length || floating)) syncLine()
}, 110)
function renderLines(el, data) {
	lines = data
	lastLine = -1
	el.replaceChildren()
	if (!data.length) return message(el, '没有带时间轴的歌词或字幕')
	data.forEach((l, i) => {
		const row = button(
			'',
			() =>
				(audio.currentTime = Math.max(
					0,
					(l.startTime + (subtitle ? 0 : db.offset[key(current)] || 0)) / 1000,
				)),
			'line',
		)
		row.id = 'lyric' + i
		row.innerHTML =
			(l.isDynamic
				? l.spans.map((s) => '<span>' + esc(s.text) + '</span>').join('')
				: esc(l.content)) +
			'<small>' +
			esc(l.translation) +
			'</small><small>' +
			esc(l.romaji) +
			'</small>'
		el.append(row)
	})
}
async function panel(name) {
	pane = name
	const id = ++paneId,
		t = current,
		box = $('pane')
	lines = []
	lastLine = -1
	subtitle = name === '播客'
	for (const b of document.querySelectorAll('.tabs button'))
		b.classList.toggle('active', b.dataset.pane === name)
	const list = document.createElement('div')
	list.className = 'scroll'
	box.replaceChildren(list)
	if (!t) return message(list, '选择一首歌开始收听')
	const k = key(t)
	const busy = message(list, '加载中…')
	try {
		if (name === '歌词') {
			tools(
				box,
				button('搜索', () => findLyrics(t)),
				button('编辑', () => editLyrics(t)),
				button('悬浮', () => {
					floating = !floating
					return call('float', floating)
				}),
			)
			let data = db.lyrics[k]
			if (!data) {
				data = await call(
					'lyrics',
					t.title + (t.album ? ' ' + t.artist : ''),
					t.duration,
					db.source,
				)
				if (paneId !== id) return
				db.lyrics[k] = data
				save()
			}
			renderLines(list, parseAndMergeLyrics(data))
			message(
				box,
				(sources[data.source] || '自定义') +
					' · 延迟 ' +
					(db.offset[k] || 0) +
					' ms',
			)
		} else if (name === '播客') {
			const info = await call('podcast', t)
			if (id !== paneId) return
			busy.remove()
			const chapter = () => {
				list.replaceChildren()
				lines = []
				if (!info.chapters.length) message(list, '暂无章节')
				for (const ch of info.chapters)
					list.append(
						button(
							time(ch.startSeconds) + '　' + ch.title,
							() => (audio.currentTime = ch.startSeconds),
							'line',
						),
					)
			}
			chapter()
			const menu = tools(box, button('章节', chapter))
			const subtitles = async (sub) => {
				const body = await call('subtitle', sub.url)
				if (id !== paneId) return
				renderLines(
					list,
					body.map((l) => ({ startTime: l.from * 1000, content: l.content })),
				)
			}
			for (const sub of info.subs)
				menu.append(button(sub.name, () => subtitles(sub)))
			menu.append(
				button('查找', async () => {
					const r = await ask('定位字幕', input('关键词', 'term'))
					const i = lines.findIndex((l) => l.content.includes(r?.term))
					if (i >= 0) audio.currentTime = lines[i].startTime / 1000
					else toast('未找到匹配字幕')
				}),
				button('导出 LRC', () =>
					lines.length
						? call(
								'write',
								t.title + '.lrc',
								lines
									.map(
										(l) =>
											'[' +
											time(l.startTime / 1000).padStart(5, '0') +
											'.' +
											String(Math.floor(l.startTime % 1000)).padStart(3, '0') +
											']' +
											l.content,
									)
									.join('\n'),
							)
						: toast('请先选择字幕'),
				),
			)
			if (!info.chapters.length && info.subs.length)
				await subtitles(info.subs[0])
		} else {
			const more = async (next = 0) => {
				const result = await call('comments', t.bvid, next)
				if (paneId !== id) return
				busy.remove()
				for (const c of result.items) {
					const p = document.createElement('div')
					p.className = 'note'
					p.innerHTML =
						'<strong>' + esc(c.author) + '</strong><br>' + esc(c.text)
					list.append(p)
				}
				if (!list.children.length) message(list, '暂无评论')
				if (result.next != null && result.next !== next) {
					const b = button('加载更多', () => {
						b.remove()
						void more(result.next)
					})
					list.append(b)
				}
			}
			await more()
		}
	} catch (e) {
		busy.textContent = e.message
		if (!busy.isConnected) toast(e)
	}
}
async function findLyrics(t) {
	const r = await ask(
		'搜索歌词',
		input('关键词', 'q', t.title) +
			select('来源', 'source', sources, db.source),
	)
	if (!r?.q) return
	const candidates = await call('candidates', r.q, r.source)
	if (!candidates.length) return toast('没有找到歌词')
	const result = await ask(
		'选择歌词',
		select(
			'歌曲和歌手',
			'index',
			candidates.map(
				(c) =>
					sources[c.source] +
					' · ' +
					c.title +
					' / ' +
					c.artist +
					' · ' +
					time(c.duration),
			),
		),
	)
	if (!result) return
	db.lyrics[key(t)] = await call('lyricItem', candidates[result.index])
	save()
	if (current === t) void panel('歌词')
}
async function restoreData(text) {
	if (!text) return
	const data = JSON.parse(text)
	const valid = (l) =>
		typeof l?.name === 'string' &&
		Array.isArray(l.items) &&
		l.items.every(
			(t) => typeof t?.title === 'string' && /^BV[a-zA-Z0-9]{10}$/.test(t.bvid),
		)
	if (valid(data)) {
		db.lists.push(data)
		save()
		return listPage(data)
	}
	if (
		data.version !== 1 ||
		!data.lists?.length ||
		!data.lists.every(valid) ||
		!Array.isArray(data.queue) ||
		!Array.isArray(data.eq) ||
		!Array.isArray(data.history)
	)
		throw Error('请选择 BBPlayer 桌面端备份')
	if (!(await ask('恢复本地音乐库？', '将替换本机的歌单、设置和播放记录。')))
		return
	clearTimeout(saveTimer)
	audio.pause()
	clearTimeout(saveTimer)
	await call('save', data)
	location.reload()
}
async function restore() {
	return restoreData(await call('read'))
}
async function remote(data) {
	const r = await ask(
		data ? '上传 WebDAV 文件' : '读取 WebDAV 文件',
		input('HTTPS 文件地址', 'url', 'https://') +
			input('用户名', 'user') +
			input('应用密码（不保存）', 'password', '', 'password') +
			(data ? '<p>同名文件将被覆盖。</p>' : ''),
	)
	if (!r) return
	const result = await call('dav', r.url, r.user, r.password, data)
	if (data) toast('上传完成')
	else await restoreData(result)
}
async function share(list) {
	const cloud = (op, data) => call('shared', op, data)
	if (!(await cloud('ready'))) {
		const credentials = await ask(
			'BBPlayer 共享账号',
			'<p>登录独立的 BBPlayer 共享服务。请勿填写 B 站密码。</p>' +
				select('操作', 'action', { login: '登录', register: '注册' }) +
				input('用户名', 'username') +
				input('密码', 'password', '', 'password'),
		)
		if (!credentials) return
		await cloud('auth', credentials)
	}
	if (!list) {
		const mine = await cloud('mine')
		const r = await ask(
			'共享歌单',
			select('从云端导入', 'id', {
				...Object.fromEntries(
					mine.map((l) => [l.id, l.title + ' · ' + l.role]),
				),
				join: '通过链接订阅',
				logout: '退出共享账号',
			}) + input('订阅链接或协作链接', 'link'),
		)
		if (!r) return
		if (r.id === 'logout') return cloud('logout')
		const id = r.link ? await cloud('join', r.link) : r.id
		if (id === 'join') return toast('请填写订阅链接')
		const remoteList = await cloud('pull', id)
		const local = db.lists.find((l) => l.shareId === id)
		if (local) {
			if (!(await ask('用云端版本替换本地歌单？', esc(remoteList.name)))) return
			Object.assign(local, remoteList)
		} else db.lists.push(remoteList)
		save()
		return listPage(local || remoteList)
	}
	if (!list.shareId) {
		if (
			!(await ask(
				'开启共享？',
				'将歌单名称、歌曲信息和 BV 号上传至 BBPlayer 共享服务。',
			))
		)
			return
		Object.assign(list, await cloud('create', list))
		save()
	}
	const url =
		'https://bbplayer.roitium.com/share/playlist?shareId=' +
		encodeURIComponent(list.shareId)
	const choice = await ask(
		'歌单共享',
		input('订阅链接', 'url', url) +
			select('操作', 'op', {
				none: '仅查看链接',
				push: '将本地修改同步到共享歌单',
				pull: '用云端内容覆盖本地歌单',
				invite: '获取协作邀请链接（仅创建者）',
			}),
	)
	if (!choice || choice.op === 'none') return
	if (choice.op === 'invite') {
		const code = await cloud('invite', list.shareId)
		return ask(
			'协作编辑邀请',
			input(
				'持链接者可以编辑',
				'url',
				url + '&inviteCode=' + encodeURIComponent(code),
			),
		)
	}
	if (
		choice.op === 'push' &&
		!(await ask('同步歌单修改？', '云端将同步本地的曲目增删和顺序。'))
	)
		return
	Object.assign(
		list,
		await cloud(choice.op, choice.op === 'push' ? list : list.shareId),
	)
	save()
	listPage(list)
}
async function settings() {
	const r = await ask(
		'播放与数据',
		select('设置项目', 'mode', {
			sound: '播放、外观和歌词',
			eq: '八段均衡器',
			sleep: '定时暂停',
			backup: '导出桌面备份',
			restore: '导入桌面备份或歌单',
			dav: '备份到 WebDAV',
			receive: '从 WebDAV 恢复或导入歌单',
			folder: '打开本机数据目录',
		}),
	)
	if (!r) return
	switch (r.mode) {
		case 'folder':
			return call('folder')
		case 'backup':
			return call('write', 'BBPlayer-desktop.json', JSON.stringify(db))
		case 'restore':
			return restore()
		case 'dav':
			return remote(JSON.stringify(db))
		case 'receive':
			return remote()
		case 'sleep': {
			const a = await ask(
				'定时暂停',
				input('分钟，填 0 取消', 'minutes', 30, 'number'),
			)
			if (!a) return
			clearTimeout(sleep)
			if (Number(a.minutes) > 0)
				sleep = setTimeout(() => audio.pause(), Number(a.minutes) * 60000)
			return toast(a.minutes > 0 ? '定时已开启' : '定时已取消')
		}
		case 'eq': {
			const a = await ask(
				'均衡器',
				'<div class="eq">' +
					bands
						.map(
							(freq, i) =>
								'<label>' +
								freq +
								' Hz · ' +
								db.eq[i] +
								' dB<input type="range" name="b' +
								i +
								'" min="-12" max="12" value="' +
								db.eq[i] +
								'"></label>',
						)
						.join('') +
					'</div><label><input type="checkbox" name="reset"> 全部归零</label>',
			)
			if (!a) return
			db.eq = bands.map((_, i) => (a.reset ? 0 : Number(a['b' + i])))
			break
		}
		default: {
			const a = await ask(
				'播放与外观',
				select(
					'主题',
					'theme',
					{ dark: '深色', light: '浅色' },
					db.dark ? 'dark' : 'light',
				) +
					select('首选歌词源', 'source', sources, db.source) +
					select(
						'首选音质，下次播放生效',
						'quality',
						{
							30216: '流畅',
							30232: '标准',
							30280: '高品质',
							flac: '优先 Hi-Res',
						},
						db.quality,
					) +
					'<label><input type="checkbox" name="normalize" ' +
					(db.normalize ? 'checked' : '') +
					'> 响度均衡</label><p>关闭主窗口后继续在系统托盘运行。右键托盘图标可退出。</p>',
			)
			if (!a) return
			db.dark = a.theme === 'dark'
			db.quality = a.quality
			db.normalize = !!a.normalize
			db.source = a.source
		}
	}
	applySound()
	save()
}
async function account() {
	try {
		user = await call('account')
	} catch {
		user = null
	}
	$('account').textContent = user?.name || '登录 B 站'
}
onEvent((name, data) => {
	if (name === 'key') return [() => step(-1), toggle, () => step(1)][data]()
	if (name === 'account') return account()
	if (name === 'floatClosed') floating = false
	if (name === 'match' && session) {
		if (!session.manual.has(data.i)) {
			session.matches[data.i] = data.video
			session.nodes[data.i].textContent = data.video?.videoTitle || '未匹配'
		}
		session.status.textContent =
			'正在匹配 ' + data.n + ' / ' + data.total + ' · 保留原歌名'
	}
})
async function init() {
	const saved = await call('load')
	if (saved) Object.assign(db, saved)
	try {
		chart = JSON.parse(localStorage.getItem('chart'))
	} catch {
		chart = null
	}
	$('account').onclick = async () => {
		if (!user) return call('login')
		if (await ask('退出登录？', esc(user.name))) await call('logout')
	}
	$('search').onsubmit = (e) => {
		e.preventDefault()
		void search($('keyword').value)
	}
	$('import').onclick = startImport
	$('settings').onclick = settings
	$('new').onclick = () => create()
	$('queue').onclick = queuePage
	$('prev').onclick = () => step(-1)
	$('next').onclick = () => step(1)
	$('play').onclick = toggle
	$('back').onclick = () =>
		(audio.currentTime = Math.max(0, audio.currentTime - 15))
	$('forward').onclick = () => (audio.currentTime += 15)
	$('seek').oninput = (e) => (audio.currentTime = Number(e.target.value))
	$('volume').oninput = (e) => {
		db.volume = Number(e.target.value)
		applySound()
		save()
	}
	$('rate').innerHTML = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]
		.map((n) => '<option value="' + n + '">' + n + '×</option>')
		.join('')
	$('rate').onchange = (e) => {
		db.rate = Number(e.target.value)
		applySound()
		save()
	}
	$('mode').onclick = () => {
		db.mode = (db.mode + 1) % 4
		applySound()
		save()
	}
	for (const b of document.querySelectorAll('.tabs button'))
		b.onclick = () => panel(b.dataset.pane)
	document.onkeydown = (e) => {
		if (
			dialog.open ||
			['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target.tagName)
		)
			return
		if (e.code === 'Space') {
			e.preventDefault()
			void toggle()
		}
		if (e.ctrlKey && e.code === 'ArrowRight') void step(1)
		if (e.ctrlKey && e.code === 'ArrowLeft') void step(-1)
	}
	for (const [action, fn] of Object.entries({
		play: toggle,
		pause: () => audio.pause(),
		nexttrack: () => step(1),
		previoustrack: () => step(-1),
		seekto: (d) => (audio.currentTime = d.seekTime),
	}))
		navigator.mediaSession.setActionHandler(action, fn)
	applySound()
	home()
	void account()
	if (db.queue.length) await play(db.index, true, false)
	else {
		$('now').innerHTML = '<img src="icon.png"><h3>BBPlayer</h3>'
		void panel('歌词')
	}
}
void init()
async function editLyrics(t) {
	const k = key(t),
		old = db.lyrics[k] || {}
	const r = await ask(
		'编辑逐行 / 逐字歌词',
		input('歌词延迟（毫秒）', 'offset', db.offset[k] || 0, 'number') +
			'<textarea name="lrc">' +
			esc(old.lrc) +
			'</textarea>' +
			select('操作', 'op', {
				save: '保存',
				file: '从本地文件读取',
				export: '导出歌词',
				reset: '重新自动匹配',
			}),
	)
	if (!r) return
	if (r.op === 'export') return call('write', t.title + '.lrc', r.lrc)
	if (r.op === 'file') {
		r.lrc = await call('read')
		if (!r.lrc) return
	}
	if (r.op === 'reset') delete db.lyrics[k]
	else db.lyrics[k] = { ...old, lrc: r.lrc }
	db.offset[k] = Number(r.offset) || 0
	save()
	if (current === t) void panel('歌词')
}
