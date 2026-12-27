import {
	selectSubtitle,
	subtitleLabel,
	subtitleLines,
	subtitlesToLrc,
} from '@/features/player/utils/subtitles'
import { importTitle } from '@/lib/utils/importTitle'
import { listQueue, nextQueue } from '@/lib/utils/listQueue'
import { searchNames } from '@/lib/utils/musicRank'
import {
	rankMusic,
	chartNote,
	chartStatus,
	chartSources,
	platformStatus,
	formatChartCount,
} from '@/lib/utils/musicRank'

import { parseAndMergeLyrics } from '../../../packages/splash/src/index'
import { version as appVersion } from '../package.json'

import {
	cachedLyrics,
	matchingSongs,
	exactLyrics,
	usableLines,
} from './lyrics.mjs'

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
const key = (t) => (t.bvid ? t.bvid + ':' + (t.part || 1) : t.song.key)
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
	b.type = 'button'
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
const sections = {
	library: [
		'音乐库',
		'M9 17V5l12-2v12M9 9l12-2M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0m12-2a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
		[
			['热门榜单', () => showChart()],
			['热门歌单', () => popular()],
		],
	],
	local: [
		'本地音乐',
		'M4 4h16q1 0 1 1v11q0 1-1 1H4q-1 0-1-1V5q0-1 1-1M8 21h8m-4-4v4M12 7v6m-3-3 3 3 3-3',
		[
			['已缓存', downloads],
			['历史播放', () => historyPage()],
		],
	],
	bili: [
		'B 站相关',
		'M8 3l3 4m5-4-3 4M5 7h14q3 0 3 3v7q0 3-3 3H5q-3 0-3-3v-7q0-3 3-3M8 12v3m8-3v3',
		[
			['订阅合集', () => browse('subs')],
			['稍后再看', () => browse('later')],
			['关注的 UP 主', () => browse('following')],
			['收藏夹', () => browse('fav')],
		],
	],
	mine: [
		'我的歌单',
		'M3 5h14M3 10h9M3 15h6m10 2V9l3 1m-3 7a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
		[
			['我喜欢', () => listPage(db.lists[0])],
			['自建歌单', playlists],
		],
	],
	settings: [
		'设置',
		'M12 3v2m0 14v2M3 12h2m14 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0m4 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
		['通用', '均衡器', '数据与备份', '关于'].map((label, i) => [
			label,
			() => settings(i),
		]),
	],
}
const visits = []
let cursor = -1
function movePage(direction) {
	const route = visits[cursor + direction]
	if (!route) return
	cursor += direction
	route.render(...route.args)
}
function page(title, section, tab, render, ...args) {
	const last = visits[cursor]
	if (last?.render === search) void call('cancelSearch')
	if (
		last?.render !== render ||
		args.length !== last.args.length ||
		args.some((arg, i) => last.args[i] !== arg)
	) {
		visits.splice(++cursor, visits.length, { render, args })
		if (visits.length > 60) {
			visits.shift()
			cursor--
		}
	}
	$('previousPage').disabled = cursor <= 0
	$('nextPage').disabled = cursor >= visits.length - 1
	viewId++
	view.className = ''
	currentList = null
	visible = []
	view.replaceChildren()
	view.scrollTop = 0
	if (render !== search) $('keyword').value = ''
	$('nav').replaceChildren(
		...Object.entries(sections).map(([id, [label, path, tabs]]) => {
			const el = button('', tabs[0][1])
			el.innerHTML =
				'<svg viewBox="0 0 24 24"><path d="' + path + '"/></svg>' + label
			if (id === section) el.setAttribute('aria-current', 'page')
			return el
		}),
	)
	$('sections').replaceChildren(
		...(sections[section]?.[2] ?? []).map(([label, fn], i) => {
			const el = button(label, fn)
			el.setAttribute('aria-pressed', String(i === tab))
			return el
		}),
	)
	const commands = $('commands')
	commands.replaceChildren()
	if (section === 'mine') {
		const createBtn = button('新建歌单', () => create())
		createBtn.id = 'new'
		const importBtn = button(
			session ? '继续导入' : '导入歌单',
			startImport,
			'primary',
		)
		importBtn.id = 'import'
		commands.append(createBtn, importBtn)
	}
	if (!title) return commands
	const h = document.createElement('h1')
	h.textContent = title
	const bar = tools(view, h)
	bar.classList.add('page-title')
	return bar
}
function message(parent, text) {
	const p = document.createElement('p')
	p.textContent = text
	parent.append(p)
	return p
}
function empty(text, action) {
	const box = document.createElement('div')
	box.className = 'empty'
	box.innerHTML =
		'<svg viewBox="0 0 64 64"><circle cx="30" cy="32" r="26"/><circle cx="30" cy="32" r="16"/><path d="M37 38V20l14-3v8l-14 3M37 38a7 5 0 1 1-14 0 7 5 0 1 1 14 0"/></svg>'
	message(box, text)
	if (action) box.append(action)
	view.append(box)
}
function cardGrid() {
	const grid = document.createElement('div')
	grid.className = 'covers'
	view.append(grid)
	return grid
}
function card(grid, track, title, note, open) {
	const el = button('', open, 'cover-card')
	el.title = title
	el.innerHTML =
		'<span class="picture">' +
		art(track) +
		'</span><b>' +
		esc(title) +
		'</b><small>' +
		esc(note) +
		'</small>'
	grid.append(el)
	return el
}
function playlists() {
	page('', 'mine', 1, playlists)
	tools(
		view,
		button('共享歌单', () => share()),
		button('恢复备份', restore),
	)
	const grid = cardGrid()
	for (const list of db.lists.slice(1))
		card(grid, list.items[0], list.name, list.items.length + ' 首', () =>
			listPage(list),
		)
	if (!grid.childElementCount)
		empty(
			'还没有创建歌单',
			button('新建歌单', () => create(), 'primary'),
		)
}
const collections = new Map()
async function popular(topic = '全部', refresh = false) {
	const bar = page('', 'library', 1, popular, topic)
	const id = viewId
	bar.append(button('刷新', () => popular(topic, true)))
	const filters = tools(view)
	filters.classList.add('genres')
	for (const label of [
		'全部',
		'华语',
		'欧美',
		'日语',
		'纯音乐',
		'国风',
		'动漫',
		'民谣',
	]) {
		const item = button(label, () => popular(label))
		item.setAttribute('aria-pressed', String(topic === label))
		filters.append(item)
	}
	const status = message(view, '正在读取 B 站音乐合集…')
	let data = collections.get(topic),
		stale = false
	try {
		if (!data || refresh || Date.now() - data.time > 900000) {
			const items = await call('popular', topic)
			if (items.length) {
				data = { items, time: Date.now() }
				collections.set(topic, data)
			} else throw Error('未找到音乐合集')
		}
	} catch {
		if (id !== viewId) return
		stale = true
		if (!data) {
			status.remove()
			return empty(
				'暂时无法读取 B 站音乐合集',
				button('重试', () => popular(topic, true)),
			)
		}
	}
	if (id !== viewId) return
	status.textContent =
		'B 站音乐合集 · 按播放量排序' + (stale ? ' · 仅缓存' : '')
	const grid = cardGrid()
	grid.classList.add('wide')
	for (const t of data.items) {
		const item = card(grid, t, t.title, t.artist, () => collection(t, topic))
		const views = document.createElement('span')
		views.textContent = '▷ ' + formatChartCount(t.views)
		item.firstChild.append(views)
	}
}
async function collection(t, topic) {
	const bar = page(t.title, 'library', 1, collection, t, topic)
	const id = viewId
	bar.append(button('返回歌单', () => popular(topic)))
	const status = message(view, '正在加载合集…')
	try {
		const tracks = await call('search', t.bvid, 1)
		if (id !== viewId) return
		status.textContent =
			t.artist +
			' · ' +
			(tracks.length > 1 ? tracks.length + ' 个分 P' : '整段合集') +
			' · ' +
			formatChartCount(t.views) +
			' 播放'
		showRows(tracks)
	} catch {
		if (id === viewId) status.textContent = '合集暂时无法读取，请稍后重试'
	}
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
	refreshButtons()
	toast('已添加 ' + (list.items.length - old) + ' 首，自动跳过重复曲目')
	if (list === currentList) listPage(list)
}
function listPage(list) {
	if (!db.lists.includes(list)) return playlists()
	const liked = list === db.lists[0]
	const actions = page(
		liked ? '' : list.name,
		'mine',
		liked ? 0 : 1,
		listPage,
		list,
	)
	currentList = list
	if (liked) {
		const info = document.createElement('div')
		info.className = 'liked'
		info.innerHTML =
			'<span>♥</span><div><b>' +
			esc(list.name) +
			'</b><small>' +
			list.items.length +
			' 首歌曲</small></div>'
		view.append(info)
	}
	const manage = liked ? tools(view) : actions
	manage.append(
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
				return playlists()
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
function chartHeader() {
	const head = document.createElement('div')
	head.className = 'chart-grid chart-head'
	head.innerHTML =
		'<span></span><span>排名</span><span class="track-label">歌曲 / UP 主</span><span class="metric">播放量</span><span class="metric">收藏量</span><span>综合分</span><span></span><span></span>'
	view.append(head)
}

function chartRow(t, index) {
	const views = formatChartCount(t.stat?.view)
	const favorites = formatChartCount(t.stat?.favorite)
	const rank = String(index + 1).padStart(2, '0')
	return (
		'<span class="place' +
		(index < 3 ? ' leader' : '') +
		'">' +
		rank +
		'</span>' +
		art(t) +
		'<button class="grow"><b>' +
		esc(t.title) +
		'</b><small>' +
		esc([t.artist, t.tname].filter(Boolean).join(' · ')) +
		'</small>' +
		'<small class="inline-stats">' +
		views +
		' 播放 · ' +
		favorites +
		' 收藏</small></button>' +
		'<span class="metric">' +
		views +
		'</span><span class="metric">' +
		favorites +
		'</span><strong class="score">' +
		t.score.toFixed(1) +
		'</strong>'
	)
}

const states = new Map()
const icons = {
	heart:
		'M20 5a5.4 5.4 0 0 0-8 1 5.4 5.4 0 0 0-8-1c-4 4-1 9 8 16 9-7 12-12 8-16Z',
	like: 'M7 21H3V10h4zm0-11 5-8c3 0 3 3 2 7h5q3 0 2 4l-2 6q-.5 2-3 2H7',
	next: 'M3 5h17M3 11h9M3 17h7m5-6 6 5-6 5z',
	download: 'M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4',
	ready: 'M4 12l6 6L21 6',
	pending: 'M12 3a9 9 0 1 1-9 9',
	failed: 'M12 4v10m0 5v1M3 21h18L12 2z',
	add: 'M12 4v16M4 12h16',
}
function paint(el, icon, label, active = false, disabled = false) {
	el.title = label
	el.setAttribute('aria-label', label)
	el.disabled = disabled
	el.dataset.icon = icon
	el.classList.toggle('chosen', active)
	el.innerHTML =
		'<svg viewBox="0 0 24 24"><path d="' + icons[icon] + '"/></svg>'
}
function refreshButtons() {
	const liked = new Set(db.lists[0].items.map(key)),
		downloaded = new Set(db.downloads.map(key))
	for (const el of document.querySelectorAll('[data-action]')) {
		const item = el.dataset.item
		if (el.dataset.action === 'heart') {
			paint(
				el,
				'heart',
				liked.has(item) ? '取消收藏' : '收藏到我喜欢',
				liked.has(item),
			)
			el.setAttribute('aria-pressed', String(liked.has(item)))
		} else {
			const state = downloaded.has(item)
				? 'ready'
				: states.get(item) || 'download'
			paint(
				el,
				state,
				{
					ready: '已下载',
					pending: '下载中',
					failed: '下载失败，重试',
					download: '下载',
				}[state],
				state === 'ready',
				state === 'pending' || state === 'ready',
			)
		}
	}
}
function insertNext(t) {
	if (current && key(current) === key(t)) return toast('正在播放这首歌')
	const result = nextQueue(db.queue, current ? db.index : -1, t, key)
	db.queue = result.queue
	db.index = result.index
	save()
	if (visits[cursor]?.render === queuePage) queuePage()
	toast('已安排下一首播放')
}
function toggleHeart(t) {
	const list = db.lists[0]
	const index = list.items.findIndex((item) => key(item) === key(t))
	if (index < 0) list.items.push(t)
	else list.items.splice(index, 1)
	save()
	if (list === currentList) listPage(list)
	refreshButtons()
	toast(index < 0 ? '已添加到我喜欢' : '已取消收藏')
}
function quick(t, player = false) {
	const group = document.createElement('span')
	group.className = 'quick'
	for (const action of player
		? ['heart', 'download']
		: ['heart', 'next', 'download']) {
		const el = button('', async (event) => {
			event.stopPropagation()
			if (el.disabled) return
			el.disabled = true
			try {
				const item = await resolvedTrack(t)
				if (!item) return
				if (action === 'heart') toggleHeart(item)
				else if (action === 'next') insertNext(item)
				else await cacheOne(item)
			} finally {
				el.disabled = false
				refreshButtons()
			}
		})
		if (action === 'next') paint(el, 'next', '下一首播放')
		else {
			el.dataset.item = key(t)
			if (t.song) el.dataset.external = songKey(t.song)
			el.dataset.action = action
		}
		group.append(el)
	}
	return group
}
async function cacheOne(t) {
	const id = key(t)
	if (
		states.get(id) === 'pending' ||
		db.downloads.some((item) => key(item) === id)
	)
		return true
	states.set(id, 'pending')
	refreshButtons()
	try {
		await call('download', t, db.quality)
		db.downloads = unique([...db.downloads, t])
		states.delete(id)
		save()
		if (visits[cursor]?.render === downloads) void downloads()
		toast('已下载到本地音乐')
		return true
	} catch (err) {
		states.set(id, 'failed')
		toast(err)
		return false
	} finally {
		refreshButtons()
	}
}
async function setupLike(t, el) {
	if (!user || !t.bvid) {
		paint(el, 'like', '请先登录 B 站后点赞', false, true)
		return
	}
	paint(el, 'like', '正在读取点赞状态', false, true)
	try {
		let liked = await call('liked', t.bvid)
		const update = () =>
			paint(el, 'like', liked ? '取消点赞' : 'B 站点赞', liked)
		update()
		el.onclick = async () => {
			el.disabled = true
			try {
				await call('like', t.bvid, !liked)
				liked = !liked
				toast(liked ? '已点赞' : '已取消点赞')
			} catch (err) {
				toast(err)
			} finally {
				update()
			}
		}
	} catch {
		paint(el, 'like', '重新获取点赞状态')
		el.onclick = () => setupLike(t, el)
	}
}
function showRows(items, options = {}) {
	visible = items
	const { list, offline, rank } = options
	if (!items.length) {
		empty(offline ? '还没有缓存歌曲' : list ? '歌单里还没有歌曲' : '暂无曲目')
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
			db.queue = listQueue(
				[...db.queue, ...batch()],
				current ?? batch()[0],
				key,
			)
			save()
			toast('已加入队列')
		}),
	)
	if (options.queue && items.some((t) => t.song)) {
		for (const b of Array.from(actions.children).slice(1)) b.remove()
	} else if (user) actions.append(button('同步收藏', () => favorite(batch())))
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
	actions.classList.add('batch')
	if (rank) {
		view.querySelector('.chart-meta').prepend(actions)
		chartHeader()
	}
	items.forEach((t, i) => {
		const el = document.createElement('div')
		el.className = rank ? 'row chart-grid' : 'row'
		const content = rank
			? chartRow(t, i)
			: '<small>' +
				String(i + 1).padStart(2, '0') +
				'</small>' +
				art(t) +
				'<button class="grow"><b>' +
				esc(t.title) +
				'</b><small>' +
				esc(t.artist) +
				'</small></button><small>' +
				time(t.duration) +
				'</small>'
		el.innerHTML =
			'<input type="checkbox" aria-label="选择第 ' + (i + 1) + ' 首">' + content
		el.querySelector('input').onchange = (e) => {
			if (e.target.checked) chosen.add(i)
			else chosen.delete(i)
			actions.firstChild.textContent = chosen.size
				? '播放选中 ' + chosen.size
				: '播放全部'
		}
		const title = el.querySelector('button')
		title.title = [
			t.title,
			t.videoTitle !== t.title && t.videoTitle,
			t.artist,
			rank &&
				'播放 ' +
					(t.stat?.view ?? '—') +
					' · 收藏 ' +
					(t.stat?.favorite ?? '—'),
		]
			.filter(Boolean)
			.join(' · ')
		title.onclick = () => playSet(items, i)
		el.append(
			quick(t),
			button('···', async () => {
				const track = await resolvedTrack(t)
				if (track) void trackMenu(track, i, items, options)
			}),
		)
		if (offline)
			el.append(
				button('导出', () =>
					call('export', t, cachedLyrics(t, db.lyrics[key(t)])?.lrc),
				),
			)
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
	refreshButtons()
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
			if (current?.bvid === t.bvid) void setupLike(current, $('thumb'))
			return toast('已更新')
		case 'erase':
			await call('remove', t)
			return downloads()
		case 'next':
			return insertNext(t)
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
function chartTabs(active) {
	const tabs = document.createElement('div')
	tabs.className = 'chart-tabs'
	for (const source of chartSources) {
		const tab = button('', () =>
			source.id === 'bilibili' ? showChart() : showPlatform(source.id),
		)
		tab.dataset.source = source.id
		tab.setAttribute('aria-pressed', String(active === source.id))
		tab.innerHTML =
			'<b>' +
			source.name +
			'</b><span>' +
			source.title +
			'</span><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 19V9m5 10V4m6 15V7m5 12v-6"/></svg></i>'
		tabs.append(tab)
	}
	view.append(tabs)
}
const selectedVersions = new Map()
const songKey = (s) => s.key || JSON.stringify([s.title, s.artists, s.duration])
function virtual(song) {
	const id = songKey(song)
	return (
		song.video ||
		selectedVersions.get(id) || {
			song: { ...song, key: id },
			title: song.title,
			artist: song.artists.join(' / '),
			cover: song.coverUrl,
			duration: song.duration / 1000,
		}
	)
}
async function resolvedTrack(item, choose = false, automatic = false) {
	if (item.bvid) return item
	const song = item.song
	const id = songKey(song)
	if (!choose && selectedVersions.has(id)) return selectedVersions.get(id)
	const choices = await call('chartMatches', song)
	if (!choices.length) {
		if (!automatic) toast('暂未找到可用的 B 站音源')
		return
	}
	let selected = choices[0]
	if (choose || !selected?.score) {
		if (automatic) return
		const answer = await ask(
			'选择 B 站音源',
			select(
				esc(song.title),
				'index',
				choices.map(
					({ track: t, author }) =>
						time(t.duration) + ' · ' + t.videoTitle + ' · ' + author,
				),
				0,
			),
		)
		if (!answer) return
		selected = choices[answer.index]
	}
	const track = { ...selected.track, external: true }
	selectedVersions.set(id, track)
	for (const el of document.querySelectorAll('[data-external]'))
		if (el.dataset.external === id) el.dataset.item = key(track)
	refreshButtons()
	return track
}
function songRows(songs) {
	for (const song of songs) {
		const row = document.createElement('div')
		row.className = 'row platform-song'
		const label = document.createElement('small')
		const caption = [
			searchNames[song.source],
			song.artists.join(' / '),
			song.album,
		]
			.filter(Boolean)
			.join(' · ')
		label.textContent = caption
		const choose = async (force = false) => {
			const id = viewId
			label.textContent = '正在匹配 B 站…'
			try {
				const track = await resolvedTrack(
					force ? { song } : virtual(song),
					force,
				)
				if (!track || id !== viewId) return
				const items = songs.map(virtual)
				await playSet(items, songs.indexOf(song))
			} finally {
				label.textContent = caption
			}
		}
		const info = button('', () => choose(), 'grow')
		info.innerHTML = '<b>' + esc(song.title) + '</b>'
		info.append(label)
		info.title = caption
		row.innerHTML =
			'<span class="place">' +
			String(song.rank).padStart(2, '0') +
			'</span>' +
			art({ cover: song.coverUrl })
		const dur = document.createElement('small')
		dur.textContent = time(Math.floor(song.duration / 1000))
		row.append(info, dur)
		if (!song.video) row.append(button('选版本', () => choose(true)))
		const q = quick(virtual(song))
		for (const el of q.querySelectorAll('[data-action]'))
			el.dataset.external = songKey(song)
		row.append(
			q,
			button('···', async () => {
				const track = await resolvedTrack(virtual(song))
				if (track) await trackMenu(track, 0, [track], {})
			}),
		)
		view.append(row)
	}
	refreshButtons()
}
async function showPlatform(source, refresh = false) {
	const bar = page('', 'library', 0, showPlatform, source),
		id = viewId
	view.classList.add('chart')
	bar.append(button('刷新', () => showPlatform(source, true)))
	chartTabs(source)
	const status = message(view, '正在读取平台榜单…')
	status.setAttribute('role', 'status')
	const cacheKey = 'chart:' + source
	let previous
	try {
		previous = JSON.parse(localStorage.getItem(cacheKey))
	} catch {
		previous = null
	}
	try {
		const snapshot = await call('platformChart', source, previous, refresh)
		if (id !== viewId) return
		try {
			localStorage.setItem(cacheKey, JSON.stringify(snapshot))
		} catch {
			toast('本机缓存空间不足')
		}
		status.textContent = platformStatus(snapshot) + ' · 点击歌曲匹配 B 站音源'
		songRows(snapshot.items)
	} catch (error) {
		if (id === viewId) {
			status.textContent = '暂时无法读取此榜单，请稍后刷新。'
			toast(error)
		}
	}
}

async function showChart(days = 7, refresh = false) {
	const bar = page('', 'library', 0, showChart, days),
		id = viewId
	view.classList.add('chart')
	const period = document.createElement('div')
	period.className = 'period'
	for (const d of [7, 30]) {
		const tab = button('近 ' + d + ' 天', () => showChart(d))
		tab.setAttribute('aria-pressed', String(days === d))
		period.append(tab)
	}
	bar.append(
		period,
		button('刷新', () => showChart(days, true)),
	)
	chartTabs('bilibili')
	const label = document.createElement('small')
	label.setAttribute('role', 'status')
	label.textContent = '正在读取音乐区榜单…'
	const info = document.createElement('details')
	info.innerHTML = '<summary>排序说明</summary>'
	message(info, chartNote)
	const meta = tools(view, label, info)
	meta.classList.add('chart-meta')
	try {
		const next = await call('chart', chart, refresh)
		if (viewId !== id) return
		chart = next
		const ranked = rankMusic(chart.items, days)
		label.textContent = chartStatus(chart) + ' · ' + ranked.length + ' 首'
		if (ranked.length) showRows(ranked, { rank: true })
		else
			message(
				view,
				days === 7 ? '近 7 天暂无歌曲，试试近 30 天。' : '近 30 天暂无歌曲。',
			)
		try {
			localStorage.setItem('chart', JSON.stringify(chart))
		} catch {
			toast('本机榜单缓存空间不足')
		}
	} catch (err) {
		if (viewId !== id) return
		label.textContent = '暂时无法读取榜单，请稍后刷新。'
		toast(err)
	}
}
async function search(q, n = 1, source = 'all') {
	q = q.trim()
	if (!q) return
	const link = /BV[\w]{10}|b23\.tv|^av\d+/i.test(q)
	if (link) source = 'bilibili'
	const bar = page('搜索结果', null, null, search, q, n, source),
		id = viewId
	$('keyword').value = q
	db.searchHistory = [
		q,
		...(db.searchHistory || []).filter((s) => s !== q),
	].slice(0, 16)
	$('keywords').replaceChildren(
		...db.searchHistory.map((value) => new Option(value, value)),
	)
	save()
	if (!link) {
		const filters = tools(view)
		filters.classList.add('genres')
		for (const [name, text] of Object.entries(searchNames)) {
			const el = button(text, () => search(q, 1, name))
			el.setAttribute('aria-pressed', String(name === source))
			filters.append(el)
		}
	}
	const status = message(view, '正在搜索…')
	try {
		if (link) {
			const items = await call('search', q, n)
			if (viewId === id) {
				status.remove()
				showRows(items)
			}
			return
		}
		const result = await call('musicSearch', q, source, n)
		if (viewId !== id) return
		const { songs, users, failed, more } = result
		status.textContent = [
			failed.length ? failed.join('、') + ' 暂不可用' : '',
			source === 'up'
				? '点击 UP 主查看投稿'
				: '第 ' +
					n +
					' 页 · ' +
					songs.length +
					' 首 · 外部平台歌曲匹配 B 站播放',
		]
			.filter(Boolean)
			.join(' · ')
		if (n > 1) bar.append(button('上一页', () => search(q, n - 1, source)))
		if (more) bar.append(button('下一页', () => search(q, n + 1, source)))
		if (!songs.length && !users.length)
			return empty(
				failed.length
					? '搜索服务暂不可用'
					: source === 'up' || source === 'bilibili'
						? '未找到结果，B 站可能限制匿名搜索，请登录后重试'
						: '未找到匹配结果',
				button('重新搜索', () => search(q, n, source)),
			)
		if (users.length) {
			const grid = cardGrid()
			grid.classList.add('people')
			for (const u of users)
				card(grid, u, u.title, formatChartCount(u.fans) + ' 粉丝', () =>
					browse('up', u.id, 1, u.title),
				)
		} else songRows(songs)
	} catch {
		if (id === viewId) {
			status.remove()
			empty(
				'搜索失败，请检查网络后重试',
				button('重试', () => search(q, n, source)),
			)
		}
	}
}
async function browse(kind, target, n = 1, title, parent = kind) {
	const tab = ['subs', 'later', 'following', 'fav'].indexOf(
		parent === 'up' ? 'following' : parent,
	)
	const bar = page(
		title || (kind === 'up' ? 'UP 主投稿' : ''),
		'bili',
		tab,
		browse,
		kind,
		target,
		n,
		title,
		parent,
	)
	const v = viewId
	const id = target ?? user?.mid
	if (kind === 'up' && id)
		bar.append(button('打开 B 站空间', () => call('space', id)))
	if (!id)
		return empty(
			'登录 B 站后查看' + sections.bili[2][tab][0],
			button('登录 B 站', () => $('account').click(), 'primary'),
		)
	const status = message(view, '正在加载…')
	let result
	try {
		result = await call('browse', kind, id, n)
	} catch {
		if (v === viewId) {
			status.remove()
			empty(
				kind === 'up'
					? '暂时无法读取投稿，请登录 B 站后重试或直接查看空间'
					: '暂时无法读取，请检查账号或网络',
				button('重试', () => browse(kind, target, n, title, parent)),
			)
		}
		return
	}
	if (v !== viewId) return
	status.remove()
	if (n > 1)
		bar.append(
			button('上一页', () => browse(kind, target, n - 1, title, parent)),
		)
	if (result.length && !['fav', 'later'].includes(kind))
		bar.append(
			button('下一页', () => browse(kind, target, n + 1, title, parent)),
		)
	if (!result.length) return empty('暂无内容')
	if (!result[0]?.kind) return showRows(result)
	const grid = cardGrid()
	if (kind === 'following') grid.classList.add('people')
	for (const item of result)
		card(grid, item, item.title, '', () =>
			browse(item.kind, item.id, 1, item.title, parent),
		)
}
let cancelCache = false,
	caching = false
async function download(items) {
	if (caching) return toast('已有缓存任务正在进行')
	caching = true
	cancelCache = false
	let failed = 0
	for (const [i, t] of items.entries()) {
		if (cancelCache) break
		toast('正在缓存 ' + (i + 1) + ' / ' + items.length)
		const track = await resolvedTrack(t)
		if (!track || !(await cacheOne(track))) failed++
	}
	caching = false
	$('stopCache')?.remove()
	toast((cancelCache ? '已停止' : '缓存完成') + '，失败 ' + failed + ' 首')
}
async function downloads() {
	const bar = page('', 'local', 0, downloads),
		id = viewId
	if (caching) {
		const stop = button('停止批量缓存', () => {
			cancelCache = true
			stop.disabled = true
		})
		stop.id = 'stopCache'
		bar.append(stop)
	}
	const before = db.downloads
	const valid = await call('offline', before)
	db.downloads = unique([
		...valid,
		...db.downloads.filter((t) => !before.includes(t)),
	])
	refreshButtons()
	save()
	if (id === viewId) showRows(db.downloads, { offline: true })
}
function historyPage(ranking = false) {
	const bar = page(ranking ? '播放排行' : '', 'local', 1, historyPage, ranking)
	if (!db.history.length) return empty('还没有播放记录')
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
		button(ranking ? '按时间查看' : '播放排行', () => historyPage(!ranking)),
	)
	if (ranking)
		showRows(
			tracks
				.sort((a, b) => count.get(key(b)) - count.get(key(a)))
				.map((t) => ({
					...t,
					artist: t.artist + ' · ' + count.get(key(t)) + ' 次',
				})),
		)
	else showRows(tracks.reverse())
}
function queuePage() {
	page('播放队列', null, null, queuePage).append(
		button('另存为歌单', () => create(db.queue.filter((t) => t.bvid))),
	)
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
	if (!session) return playlists()
	const s = session,
		bar = page(s.playlist.title, 'mine', 1, review)
	s.page = viewId
	bar.append(
		button(s.running ? '暂停匹配' : '重新匹配', () =>
			s.running ? call('cancel') : matchAll(),
		),
		button('放弃', async () => {
			if (!(await ask('放弃本次导入？', ''))) return
			await call('cancel')
			session = null
			playlists()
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
	volumeNode = context.createGain()
	out.connect(normalizeNode).connect(volumeNode).connect(context.destination)
	applySound()
}
function applySound() {
	document.body.classList.toggle('dark', db.dark)
	$('volume').value = db.volume
	$('rate').value = db.rate
	audio.playbackRate = db.rate
	const mode = $('mode')
	mode.title = ['顺序播放', '列表循环', '单曲循环', '随机播放'][db.mode]
	mode.setAttribute('aria-label', mode.title)
	const modes = [
		'M3 5h18M3 12h18M3 19h13m-2-3 3 3-3 3',
		'M4 11V9a3 3 0 0 1 3-3h14l-3-3m3 3-3 3m2 4v2a3 3 0 0 1-3 3H3l3 3m-3-3 3-3',
		'M4 11V9a3 3 0 0 1 3-3h14l-3-3m3 3-3 3m2 4v2a3 3 0 0 1-3 3H3l3 3m-3-3 3-3m5-5 2-1v6',
		'M3 6h2c6 0 7 12 13 12h3l-3-3m3 3-3 3M3 18h2q2 0 4-3m5-6q2-3 4-3h3l-3-3m3 3-3 3',
	]
	mode.innerHTML =
		'<svg viewBox="0 0 24 24"><path d="' + modes[db.mode] + '"/></svg>'
	$('mute').title = db.volume ? '静音' : '取消静音'
	$('mute').setAttribute('aria-label', $('mute').title)
	$('mute').setAttribute('aria-pressed', String(!db.volume))
	$('volume').style.setProperty('--fill', db.volume * 100 + '%')
	if (!context) return
	filters.forEach((f, i) => (f.gain.value = db.eq[i]))
	volumeNode.gain.value = db.volume
	normalizeNode.gain.value = db.normalize ? gain : 1
}
let gain = 1
function expandPlayer(show) {
	if (!current) return
	document.body.classList.toggle('expanded', show)
	document.querySelector('aside').inert = show
	document.querySelector('main').inert = show
	$('mini').setAttribute('aria-expanded', String(show))
	$('mini').setAttribute('aria-label', show ? '收起播放页' : '展开播放页')
	$('mini').title = show ? '收起播放页' : '展开播放页'
	$(show ? 'collapse' : 'mini').focus({ preventScroll: true })
	requestAnimationFrame(() =>
		$('lyric' + lastLine)?.scrollIntoView({ block: 'center' }),
	)
}

function showTrack(t) {
	const mini = $('mini')
	mini.disabled = false
	mini.title = document.body.classList.contains('expanded')
		? '收起播放页'
		: '展开播放页'
	mini.innerHTML =
		'<span class="thumb">' +
		art(t) +
		'</span><span class="grow"><b>' +
		esc(t.title) +
		'</b><small>' +
		esc(t.artist) +
		'</small></span>'
	$('now').innerHTML =
		'<button id="sleeve" aria-label="切换播放页">' +
		art(t) +
		'</button><h3 title="' +
		esc(t.title) +
		'">' +
		esc(t.title) +
		'</h3><button id="author"></button><small id="detail"></small><div class="track-actions"><button id="thumb"></button><button id="collect"></button></div>'
	$('author').textContent = t.artist || '未知作者'
	$('author').disabled = !t.artist
	$('author').onclick = () => {
		expandPlayer(false)
		void search(t.artist, 1, t.mid && !t.external ? 'up' : 'all')
	}
	paint($('collect'), 'add', '加入其他歌单')
	$('thumb').after(quick(t, true))
	void setupLike(t, $('thumb'))
	refreshButtons()
	const cover = $('sleeve').querySelector('img')
	$('ambient').replaceChildren()
	if (cover) {
		for (const image of [cover, mini.querySelector('img')]) {
			image.onerror = () => {
				const fallback = document.createElement('span')
				fallback.className = 'placeholder'
				fallback.textContent = '♫'
				image.replaceWith(fallback)
			}
		}
		const background = cover.cloneNode()
		background.onerror = () => background.remove()
		background.loading = 'eager'
		$('ambient').append(background)
	}
	$('sleeve').onclick = flipPlayer
	$('collect').onclick = () => add([t])
}

function flipPlayer() {
	expandPlayer(!document.body.classList.contains('expanded'))
}

function openQueue() {
	if (!document.body.classList.contains('expanded')) return queuePage()
	const list = $('queueList')
	list.replaceChildren()
	for (const [index, t] of db.queue.entries()) {
		const row = button(
			'',
			() => {
				$('upNext').close()
				void play(index)
			},
			index === db.index ? 'active' : '',
		)
		row.innerHTML =
			'<span>' +
			String(index + 1).padStart(2, '0') +
			'</span><span class="grow"><b>' +
			esc(t.title) +
			'</b><small>' +
			esc(t.artist) +
			'</small></span>' +
			time(t.duration)
		list.append(row)
	}
	$('upNext').showModal()
	list.querySelector('.active')?.scrollIntoView({ block: 'center' })
}

function playSet(items, i = 0) {
	if (!items[i]) return
	db.queue = listQueue(items, items[i], key)
	return play(db.queue.findIndex((t) => key(t) === key(items[i])))
}
async function play(i, resume = false, auto = true) {
	if (!db.queue.length) return toast('请先选择曲目')
	const id = ++requestId
	let index = (i + db.queue.length) % db.queue.length
	for (let count = 0; !db.queue[index]?.bvid; count++) {
		if (count >= db.queue.length) return toast('队列中没有匹配的歌曲')
		const item = db.queue[index]
		if (!item) return
		const t = await resolvedTrack(item, false, true).catch(() => null)
		if (id !== requestId || db.queue[index] !== item) return
		if (t && !db.queue.some((other) => key(other) === key(t))) {
			db.queue[index] = t
			break
		}
		const next = index + (i < db.index ? -1 : 1)
		if (db.mode === 0 && (next < 0 || next >= db.queue.length))
			return toast('没有更多可播放的歌曲')
		index = (next + db.queue.length) % db.queue.length
	}
	i = index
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
	videoSession = {}
	save()
	lines = []
	lastLine = -1
	showTrack(t)
	void panel(pane)
	const res = await call('open', t, db.quality)
	if (requestId !== id) return
	Object.assign(t, res.track)
	const quality =
		{
			30216: '标准',
			30232: '较高',
			30280: '高音质',
			30251: 'Hi-Res',
			114514: 'MP4',
		}[res.quality] || res.quality
	$('detail').textContent = [t.album, quality].filter(Boolean).join(' · ')
	if (Number.isFinite(res.volume?.measured_i))
		gain = Math.min(2, 10 ** ((-14 - res.volume.measured_i) / 20))
	audio.src = res.src
	applySound()
	const position = resume ? db.position[key(t)] : 0
	audio.onloadedmetadata = () => {
		if (position > 0 && position < audio.duration - 1)
			audio.currentTime = position
	}
	navigator.mediaSession.metadata = new MediaMetadata({
		title: t.title,
		artist: t.artist,
		album: t.album || '',
	})
	if (auto) {
		try {
			await audio.play()
		} catch (error) {
			if (requestId === id) throw error
		}
	}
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
	document.body.classList.add('playing')
	$('play').setAttribute('aria-label', '暂停')
	$('play').title = '暂停'
}
audio.onpause = () => {
	document.body.classList.remove('playing')
	$('play').setAttribute('aria-label', '播放')
	$('play').title = '播放'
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
	$('seek').style.setProperty(
		'--fill',
		(audio.duration ? (100 * sec) / audio.duration : 0) + '%',
	)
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
	let i = lines.findLastIndex((l) => l.startTime <= ms)
	if (subtitle && i >= 0 && ms >= lines[i].endTime) i = -1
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
// 字幕地址有时效，只在当前曲目内复用，切歌后清空。
let videoSession = {}
async function lyricPane(t, box, list, busy, id) {
	const k = key(t)
	const session = videoSession
	const active = () => id === paneId && current === t
	const metadata = () => {
		if (!session.info)
			session.info = call('videoText', t).catch((error) => {
				session.info = null
				throw error
			})
		return session.info
	}
	const switchText = (selected) => {
		if (!active()) return
		session.selected = selected
		void panel('歌词')
	}
	const chooseSub = async () => {
		const { subs } = await metadata()
		if (!active()) return
		if (!subs.length) return toast('当前视频没有可用字幕')
		const choices = {
			auto: '自动匹配同名歌词',
			...subs.map((s) => subtitleLabel(s)),
		}
		const index = subs.indexOf(session.selected ?? session.shown)
		const r = await ask(
			'歌词来源',
			select(
				'自动匹配或使用视频字幕',
				'track',
				choices,
				index === -1 ? 'auto' : index,
			),
		)
		if (r) switchText(subs[r.track])
	}
	const chapters = async () => {
		const { chapters } = await metadata()
		if (!active()) return
		if (!chapters.length) return toast('当前视频没有章节')
		const index = chapters.findLastIndex(
			(ch) => ch.startSeconds <= audio.currentTime,
		)
		const r = await ask(
			'章节跳转',
			select(
				'选择章节',
				'index',
				chapters.map((ch) => time(ch.startSeconds) + '　' + ch.title),
				index,
			),
		)
		if (r && active()) audio.currentTime = chapters[r.index].startSeconds
	}
	const menu = tools(
		box,
		button('搜索', () => findLyrics(t)),
		button('编辑', () => editLyrics(t)),
		button('悬浮', () => {
			floating = !floating
			return call('float', floating)
		}),
		button('视频字幕', chooseSub),
		button('章节', chapters),
	)
	menu.classList.add('lyric-actions')
	const status = message(box, '')
	status.className = 'lyric-source'
	status.setAttribute('role', 'status')
	session.shown = null
	if (!session.selected) {
		const cached = cachedLyrics(t, db.lyrics[k])
		const rows = usableLines(cached, parseAndMergeLyrics)
		let result = rows ? { data: cached, rows } : null
		if (!result) {
			busy.textContent = '正在匹配同名歌词…'
			try {
				const candidates = await call('candidates', t.title, db.source)
				const until = Date.now() + 6000
				result = await exactLyrics(
					t,
					candidates,
					(song) => call('lyricItem', song),
					parseAndMergeLyrics,
					() => active() && Date.now() < until,
				)
			} catch {
				// 搜索服务不可用时仍可以使用当前视频的字幕。
			}
			if (!active()) return
			if (result) {
				db.lyrics[k] = result.data
				save()
			}
		}
		if (result) {
			renderLines(list, result.rows)
			status.textContent =
				(sources[result.data.source] || '自定义歌词') +
				' · ' +
				(result.data.matchedTitle || t.title) +
				' · 延迟 ' +
				(db.offset[k] || 0) +
				' ms'
			status.title = status.textContent
			return
		}
	}
	busy.textContent = session.selected
		? '正在载入视频字幕…'
		: '未找到可用的同名歌词，正在查找视频字幕…'
	try {
		const { subs } = await metadata()
		if (!active()) return
		const first = session.selected ?? selectSubtitle(subs, 'zh-CN')
		const choices = session.selected
			? [first]
			: [first, ...subs.filter((s) => s !== first)]
		for (const track of choices) {
			if (!track) continue
			let rows
			try {
				rows = subtitleLines(await call('subtitle', track.subtitle_url))
			} catch {
				if (!active()) return
				continue
			}
			if (!active()) return
			if (!rows.length) continue
			session.shown = track
			subtitle = true
			renderLines(list, rows)
			status.textContent =
				(session.selected ? '手动选择' : '未匹配到可用的同名歌词') +
				' · B 站字幕 · ' +
				subtitleLabel(track)
			status.title = status.textContent
			menu.append(
				button('查找', async () => {
					const r = await ask('定位字幕', input('关键词', 'term'))
					const term = r?.term.trim()
					if (!term || !active()) return
					const line = rows.find((l) => l.content.includes(term))
					if (line) audio.currentTime = line.startTime / 1000
					else toast('未找到匹配字幕')
				}),
				button('导出 LRC', () =>
					call('write', t.title + '.lrc', subtitlesToLrc(rows, t.title)),
				),
			)
			return
		}
		busy.textContent = session.selected
			? '这条字幕不可用，可切换其他字幕。'
			: subs.length
				? '未找到可用的同名歌词，视频字幕加载失败。'
				: '未找到可用的同名歌词，当前视频也没有可用字幕。'
	} catch {
		if (!active()) return
		busy.textContent = '暂时无法读取视频字幕，请检查网络或登录 B 站后重试。'
	}
	session.info = null
	session.selected = null
	status.textContent = '可手动搜索同名歌曲或在「编辑」中导入本地歌词'
	menu.append(button('重试', () => switchText(null)))
}
async function panel(name) {
	pane = name
	const id = ++paneId,
		t = current,
		box = $('pane')
	lines = []
	lastLine = -1
	subtitle = false
	for (const b of document.querySelectorAll('.tabs button'))
		b.classList.toggle('active', b.dataset.pane === name)
	const list = document.createElement('div')
	list.className = 'scroll'
	box.replaceChildren(list)
	if (!t) return message(list, '选择一首歌开始收听')
	const busy = message(list, '加载中…')
	try {
		if (name === '歌词') {
			await lyricPane(t, box, list, busy, id)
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
	const candidates = matchingSongs(t, await call('candidates', r.q, r.source))
	if (!candidates.length) return toast('没有找到歌名完全一致的歌词')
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
	const chosen = candidates[result.index]
	const data = await call('lyricItem', chosen)
	if (!usableLines(data, parseAndMergeLyrics))
		return toast('所选版本没有可用的时间轴歌词')
	db.lyrics[key(t)] = { ...data, matchedTitle: chosen.title }
	save()
	if (current === t) {
		videoSession.selected = null
		void panel('歌词')
	}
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
let sleepEnd = 0
function settings(tab = 0) {
	page('', 'settings', tab, settings, tab)
	const form = document.createElement('form')
	form.className = 'preferences'
	view.append(form)
	function group(title) {
		const el = document.createElement('section')
		el.innerHTML = '<h3>' + title + '</h3>'
		form.append(el)
		return el
	}
	form.onsubmit = (e) => e.preventDefault()
	if (tab === 0) {
		group('播放设置').insertAdjacentHTML(
			'beforeend',
			select(
				'首选音质（下次播放生效）',
				'quality',
				{ 30216: '流畅', 30232: '标准', 30280: '高品质', flac: '优先 Hi-Res' },
				db.quality,
			) +
				select('首选歌词源', 'source', sources, db.source) +
				'<label>响度均衡<input type="checkbox" name="normalize" ' +
				(db.normalize ? 'checked' : '') +
				'></label>',
		)
		group('外观').insertAdjacentHTML(
			'beforeend',
			select(
				'主题',
				'theme',
				{ dark: '深色', light: '浅色' },
				db.dark ? 'dark' : 'light',
			),
		)
		form.onchange = () => {
			const values = new FormData(form)
			db.dark = values.get('theme') === 'dark'
			db.quality = values.get('quality')
			db.source = values.get('source')
			db.normalize = values.has('normalize')
			applySound()
			save()
		}
		const timer = group('定时暂停')
		timer.insertAdjacentHTML(
			'beforeend',
			input('分钟', 'minutes', 30, 'number'),
		)
		const set = (minutes) => {
			clearTimeout(sleep)
			sleepEnd = minutes ? Date.now() + minutes * 60000 : 0
			if (minutes)
				sleep = setTimeout(() => {
					audio.pause()
					sleepEnd = 0
					if (
						visits[cursor]?.render === settings &&
						visits[cursor].args[0] === 0
					)
						settings()
				}, minutes * 60000)
			settings(0)
		}
		tools(
			timer,
			button(
				'开启定时',
				() => {
					const n = Number(form.elements.minutes.value)
					if (!(n > 0 && n <= 1440)) return toast('请输入 1 至 1440 分钟')
					set(n)
				},
				'primary',
			),
			button('取消定时', () => set(0)),
		)
		message(
			timer,
			sleepEnd
				? '将在 ' + new Date(sleepEnd).toLocaleTimeString() + ' 暂停'
				: '未开启定时暂停',
		)
	} else if (tab === 1) {
		const eq = group('八段均衡器')
		bands.forEach((freq, i) => {
			const row = document.createElement('label')
			row.innerHTML =
				freq +
				' Hz<input type="range" min="-12" max="12" value="' +
				Number(db.eq[i]) +
				'"><output></output>'
			const slider = row.querySelector('input')
			const update = () => {
				row.lastChild.textContent = slider.value + ' dB'
				slider.style.setProperty(
					'--fill',
					((Number(slider.value) + 12) * 100) / 24 + '%',
				)
			}
			update()
			slider.oninput = () => {
				db.eq[i] = Number(slider.value)
				update()
				applySound()
				save()
			}
			eq.append(row)
		})
		eq.append(
			button('全部归零', () => {
				db.eq = bands.map(() => 0)
				applySound()
				save()
				settings(1)
			}),
		)
	} else if (tab === 2) {
		const local = group('本地音乐与备份')
		tools(
			local,
			button('打开本机数据目录', () => call('folder')),
			button('导出桌面备份', () =>
				call('write', 'BBPlayer-desktop.json', JSON.stringify(db)),
			),
			button('导入桌面备份或歌单', restore),
		)
		message(local, '备份包含歌单、播放记录和歌词，不含音频文件和登录凭据。')
		tools(
			group('WebDAV'),
			button('上传备份', () => remote(JSON.stringify(db))),
			button('恢复或导入歌单', () => remote()),
		)
	} else {
		message(
			group('My-BBPlayer · Windows ' + appVersion),
			'基于 Roitium 的 BBPlayer 独立维护 · MIT License。关闭窗口后在托盘运行，右键托盘图标退出。',
		)
		message(
			group('搜索与播放'),
			'QQ 音乐、网易云和酷狗仅提供歌曲信息。在线播放使用 B 站匹配结果。',
		)
	}
}
async function account() {
	try {
		user = await call('account')
	} catch {
		user = null
	}
	$('account').querySelector('span').textContent = user?.name || '登录 B 站'
	if (current && $('thumb')) void setupLike(current, $('thumb'))
	const route = visits[cursor]
	if (route?.render === browse) void browse(...route.args)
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
	$('keywords').replaceChildren(
		...(db.searchHistory || []).map((value) => new Option(value, value)),
	)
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
		const previous = visits[cursor]
		void search(
			$('keyword').value,
			1,
			previous?.render === search ? previous.args[2] : 'all',
		)
	}
	$('previousPage').onclick = () => movePage(-1)
	$('nextPage').onclick = () => movePage(1)
	$('settings').onclick = () => settings()
	let lastVolume = 0.7
	$('mute').onclick = () => {
		if (db.volume > 0) {
			lastVolume = db.volume
			db.volume = 0
		} else db.volume = lastVolume
		applySound()
		save()
	}
	$('queue').onclick = openQueue
	$('closeQueue').onclick = () => $('upNext').close()
	$('upNext').onclick = (e) => {
		if (e.target === $('upNext')) $('upNext').close()
	}
	$('mini').onclick = flipPlayer
	$('collapse').onclick = () => expandPlayer(false)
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
		if (dialog.open || $('upNext').open) return
		if (!document.body.classList.contains('expanded')) {
			if (e.ctrlKey && e.code === 'KeyK') {
				e.preventDefault()
				$('keyword').focus()
				$('keyword').select()
				return
			}
			if (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.code)) {
				e.preventDefault()
				movePage(e.code === 'ArrowLeft' ? -1 : 1)
				return
			}
		}
		if (e.key === 'Escape' && document.body.classList.contains('expanded')) {
			expandPlayer(false)
			return
		}
		if (
			e.ctrlKey &&
			['ArrowLeft', 'ArrowRight'].includes(e.code) &&
			!['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)
		) {
			e.preventDefault()
			void step(e.code === 'ArrowRight' ? 1 : -1)
			return
		}
		if (e.target === $('collapse') && e.code === 'Space') {
			e.preventDefault()
			void toggle()
			return
		}
		if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target.tagName))
			return
		if (e.code === 'Space') {
			e.preventDefault()
			void toggle()
		}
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
	void showChart()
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
		old = cachedLyrics(t, db.lyrics[k]) || {}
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
	else if (r.lrc !== old.lrc || r.op === 'file')
		db.lyrics[k] = { lrc: r.lrc, matchedTitle: t.title }
	db.offset[k] = Number(r.offset) || 0
	save()
	if (current === t) {
		videoSession.selected = null
		void panel('歌词')
	}
}
