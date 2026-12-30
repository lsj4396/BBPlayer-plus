import {
	selectSubtitle,
	subtitleLabel,
	subtitleLines,
	subtitlesToLrc,
} from '@/features/player/utils/subtitles'
import { prepareCatalogImport } from '@/lib/services/catalogImport.mjs'
import { externalSongKey, importSelection } from '@/lib/utils/importSelection'
import { listQueue, nextQueue } from '@/lib/utils/listQueue'
import {
	searchNames,
	chartSources,
	formatChartCount,
} from '@/lib/utils/musicRank'
import notes from '@/releaseNotes.json'

import { parseAndMergeLyrics } from '../../../packages/splash/src/index'
import { version as appVersion } from '../package.json'

import { validLibrary, validList, queueIndex } from './library.mjs'
import {
	cachedLyrics,
	matchingSongs,
	exactLyrics,
	usableLines,
} from './lyrics.mjs'
import { applySkin, themeSettings } from './themes'

const $ = (id) => document.getElementById(id)
import {
	diagnosticKind,
	smartNames,
	smartTracks,
	trusted,
	unavailable,
} from '@/lib/utils/libraryTools'
const { onEvent } = window.player
const log = []
async function call(name, ...args) {
	try {
		return await window.player.call(name, ...args)
	} catch (error) {
		log.push({
			time: new Date().toISOString(),
			action: name,
			kind: diagnosticKind(String(error)),
		})
		if (log.length > 200) log.shift()
		throw error
	}
}
const dialog = document.querySelector('dialog')
const esc = (s) =>
	String(s ?? '')
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;')
const time = (seconds) => {
	const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0
	return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}
const key = (t) => (t.bvid ? t.bvid + ':' + (t.part || 1) : t.song.key)
// 音源缓存按 BV 和分 P 区分，收藏始终按原始外链歌曲区分。
const favoriteKey = (t) => t.externalSong?.key || key(t)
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
	if (dialog.open || $('upNext').open) {
		toast('请先完成当前操作')
		return Promise.resolve(null)
	}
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
const qualityLabel = (value) =>
	({ ...qualities, 30251: 'Hi-Res', 114514: 'MP4' })[value] || value
const qualities = {
	30216: '流畅',
	30232: '标准',
	30280: '高品质',
	flac: '优先 Hi-Res',
}
const sources = {
	auto: '自动',
	netease: '网易云音乐',
	qqmusic: 'QQ 音乐',
	kugou: '酷狗',
}
let db = {
	version: 1,
	repairs: {},
	smartFilter: { days: 30, minimum: 2, query: '' },
	pinned: [],
	cacheLimit: 0,
	shortcuts: ['', '', ''],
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
	skinId: null,
	normalize: true,
}
let user,
	viewId = 0,
	currentList,
	session,
	pane = '歌词',
	paneId = 0,
	floating = false,
	sleep,
	saveTimer
let restoring = false,
	dirty = false,
	revision = 0
const save = () => {
	if (restoring) return
	dirty = true
	const version = ++revision
	clearTimeout(saveTimer)
	saveTimer = setTimeout(async () => {
		try {
			await call('save', db)
			if (version === revision) dirty = false
		} catch (error) {
			toast(error)
		}
	}, 180)
}
window.addEventListener('beforeunload', () => {
	if (!restoring && (dirty || (current && !audio.paused))) {
		clearTimeout(saveTimer)
		window.player.flush(db)
	}
})
const view = $('view')
const heartPath =
	'M20 5a5.4 5.4 0 0 0-8 1 5.4 5.4 0 0 0-8-1c-4 4-1 9 8 16 9-7 12-12 8-16Z'
const sections = {
	library: [
		'音乐库',
		'M9 17V5l12-2v12M9 9l12-2M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0m12-2a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
		[
			['排行榜', () => showChart()],
			['热门歌单', () => popular()],
		],
	],
	local: [
		'本地音乐',
		'M4 4h16q1 0 1 1v11q0 1-1 1H4q-1 0-1-1V5q0-1 1-1M8 21h8m-4-4v4M12 7v6m-3-3 3 3 3-3',
		[
			['已缓存', downloads],
			['智能歌单', () => smartPage()],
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
	recent: [
		'最近播放',
		'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2',
		() => historyPage(false, true),
	],
	liked: ['我喜欢', heartPath, () => listPage(db.lists[0])],
	mine: [
		'我的歌单',
		'M3 5h14M3 10h9M3 15h6m10 2V9l3 1m-3 7a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
		[['自建歌单', playlists]],
	],
	settings: [
		'设置',
		'M12 3v2m0 14v2M3 12h2m14 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0m4 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
		['通用', 'B 站主题', '均衡器', '数据与备份', '关于'].map((label, i) => [
			label,
			() => settings(i),
		]),
	],
}
function buildNav() {
	for (const [id, [label, path, target]] of Object.entries(sections)) {
		const el = button('', Array.isArray(target) ? target[0][1] : target)
		el.dataset.section = id
		el.innerHTML =
			'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' +
			path +
			'"/></svg>' +
			label
		if (id === 'liked') {
			const count = document.createElement('span')
			count.id = 'likedCount'
			el.setAttribute('aria-label', label)
			el.append(count)
		}
		$('nav').append(el)
	}
	updateLikedCount()
}
function updateLikedCount() {
	const count = db.lists[0].items.length
	$('likedCount').textContent = count > 999 ? '999+' : String(count)
	$('likedCount').parentElement.title = '我喜欢 · ' + count + ' 首歌曲'
}
const visits = []
let cursor = -1
function movePage(direction) {
	const route = visits[cursor + direction]
	if (!route) return
	if (visits[cursor]?.render === search && route.render !== search)
		void call('cancelSearch')
	cursor += direction
	route.render(...route.args)
}
function page(title, section, tab, render, ...args) {
	closeHistory()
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
	view.replaceChildren()
	$('pager').replaceChildren()
	view.scrollTop = 0
	if (render !== search) $('keyword').value = ''
	for (const el of $('nav').children) {
		if (el.dataset.section === section) el.setAttribute('aria-current', 'page')
		else el.removeAttribute('aria-current')
	}
	const tabs = sections[section]?.[2]
	$('sections').replaceChildren(
		...(Array.isArray(tabs) ? tabs : []).map(([label, fn], i) => {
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
function paginate(n, more, go) {
	const pager = $('pager')
	if (n === 1 && !more) return pager.replaceChildren()
	const prev = button('上一页', () => go(n - 1))
	const next = button('下一页', () => go(n + 1))
	prev.disabled = n === 1
	next.disabled = !more
	pager.replaceChildren(prev, '第 ' + n + ' 页', next)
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
function cardGrid(parent = view) {
	const grid = document.createElement('div')
	grid.className = 'covers'
	parent.append(grid)
	return grid
}
const collectionIcon =
	'<svg class="collection-icon" viewBox="0 0 48 48" aria-hidden="true"><path d="M15 6h18M10 12h28"/><rect x="5" y="18" width="38" height="25" rx="6"/><path d="m21 25 9 5.5-9 5.5Z" fill="currentColor"/></svg>'
function guardCardCover(el, fallback) {
	const image = el.querySelector('.picture img')
	if (image)
		image.onerror = () => {
			image.outerHTML = fallback
		}
}
function card(grid, track, title, note, open, fallback) {
	const el = button('', open, 'cover-card')
	el.title = title
	el.innerHTML =
		'<span class="picture">' +
		(fallback && !track.cover ? fallback : art(track)) +
		'</span><b>' +
		esc(title) +
		'</b><small>' +
		esc(note) +
		'</small>'
	if (fallback) guardCardCover(el, fallback)
	grid.append(el)
	return el
}
function playlists() {
	page('', 'mine', 0, playlists)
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
const playlistSources = ['qq', 'kugou', 'netease'].map((id) =>
	chartSources.find((s) => s.id === id),
)
const popularCache = new Map()
let lastPlatform = 'qq'
async function popular(source = lastPlatform, refresh = false) {
	lastPlatform = source
	const bar = page('', 'library', 1, popular, source)
	const id = viewId
	const name = playlistSources.find((s) => s.id === source).name
	bar.append(
		button('刷新', () => popular(source, true)),
		button('搜索歌单', () => {
			setSearchKind('playlist')
			$('keyword').focus()
		}),
	)
	chartTabs(source, true)
	const status = message(view, '正在读取' + name + '热门歌单…')
	status.setAttribute('role', 'status')
	let data = popularCache.get(source)
	try {
		if (!data || refresh || Date.now() - data.time > 900000) {
			const items = await call('popular', source)
			if (id !== viewId) return
			if (!items.length) throw Error('暂无歌单')
			data = { items, time: Date.now() }
			popularCache.set(source, data)
		}
		status.remove()
	} catch {
		if (id !== viewId) return
		if (!data) {
			status.remove()
			return empty(
				'暂时无法读取' + name + '热门歌单',
				button('重试', () => popular(source, true)),
			)
		}
		status.textContent = '刷新失败，正在显示上次加载的歌单'
	}
	playlistCards(view, source, data.items)
}
function playlistCards(parent, source, items, origin) {
	const grid = cardGrid(parent)
	grid.classList.add('popular-grid')
	for (const item of items) {
		const note = [item.author, item.count > 0 && item.count + ' 首']
			.filter(Boolean)
			.join(' · ')
		const el = card(
			grid,
			item,
			item.title,
			note,
			() => platformPlaylist(source, item, origin),
			collectionIcon,
		)
		if (origin) {
			const meta = el.querySelector('small')
			meta.title = note
			if (item.views > 0) {
				const plays = document.createElement('small')
				plays.className = 'play-count'
				plays.textContent = formatChartCount(item.views) + ' 次播放'
				el.append(plays)
			}
		} else if (item.views > 0) {
			const count = document.createElement('span')
			count.textContent = '▷ ' + formatChartCount(item.views)
			el.firstChild.append(count)
		}
	}
}

function songFilter(parent, onFilter) {
	const field = document.createElement('input')
	field.type = 'search'
	field.className = 'song-filter'
	field.placeholder = '歌单内搜索歌曲或歌手'
	field.setAttribute('aria-label', field.placeholder)
	field.oninput = () => onFilter(field.value.trim())
	parent.append(field)
	return field
}
function matchingTracks(items, query) {
	const terms = query.toLowerCase().split(/\s+/)
	if (!query) return items
	return items.filter((t) => {
		const text = [t.title, t.artist, t.artists?.join(' '), t.album]
			.filter(Boolean)
			.join(' ')
			.toLowerCase()
		return terms.every((term) => text.includes(term))
	})
}
async function platformPlaylist(source, item, origin, refresh = false) {
	const chart = origin === 'chart'
	const bar = page(
		'',
		'library',
		chart ? 0 : 1,
		platformPlaylist,
		source,
		item,
		origin,
	)
	const id = viewId
	const name = playlistSources.find((s) => s.id === source).name
	if (chart)
		bar.append(
			button('刷新', () => platformPlaylist(source, item, origin, true)),
		)
	const back = button(
		chart ? '返回排行榜' : origin ? '返回搜索结果' : '返回歌单',
		() => {
			if (chart) return showChart(source)
			if (origin) return search(origin.q, origin.n, 'playlist')
			return popular(source)
		},
	)
	bar.append(back)
	const intro = document.createElement('section')
	intro.className = 'playlist-intro'
	intro.innerHTML =
		'<span class="picture">' +
		(item.cover ? art(item) : collectionIcon) +
		'</span><div class="grow"><small>' +
		esc([name, item.author, item.date].filter(Boolean).join(' · ')) +
		'</small><h1>' +
		esc(item.title) +
		'</h1></div>'
	guardCardCover(intro, collectionIcon)
	view.append(intro)
	const pageSize = 100
	const chunks = new Map()
	const pages = new Map()
	const status = message(intro.lastChild, '正在加载歌曲…')
	status.setAttribute('role', 'status')
	const actions = tools(intro.lastChild)
	let currentPage = 1,
		total = Number(item.count) || 0,
		busy = false,
		failed = false,
		stale = false,
		query = '',
		visible = []
	const play = button(
		'播放全部',
		() => view.querySelector('.platform-song .grow')?.click(),
		'primary',
	)
	const enqueue = button('加入队列', () => queueSongs(visible))
	function queueSongs(songs) {
		const items = songs.map(virtual)
		db.queue = listQueue(
			[...db.queue, ...items],
			current ?? db.queue[db.index] ?? items[0],
			key,
		)
		save()
		toast('已加入队列')
	}
	const importButton = button('批量导入', () => importCollection())
	importButton.id = 'catalogImport'
	let importing = false
	let operation = 0
	play.disabled = enqueue.disabled = importButton.disabled = true
	const selected = new Map()
	let selecting = false
	const toggle = button('批量选择', () => {
		selecting = true
		render()
	})
	actions.append(play, enqueue, importButton, toggle)
	const pager = document.createElement('nav')
	pager.className = 'song-pages'
	pager.setAttribute('aria-label', '歌曲分页')
	const results = document.createElement('div')
	const filter = songFilter(view, (term) => {
		if (importing) stopImport()
		query = term
		currentPage = 1
		void load()
	})
	if (chart) {
		filter.placeholder = '榜单内搜索歌曲或歌手'
		filter.setAttribute('aria-label', filter.placeholder)
	}
	const chosen = () => [...selected.values()].sort((a, b) => a.rank - b.rank)
	const { batch, update: updateSelection } = selectionBar({
		selected,
		visible: () => visible,
		identify: (song) => song.key,
		active: () => selecting,
		busy: () => importing,
		toggle,
		render,
		addSongs: () => importCollection(chosen()),
		collectSongs: () => importCollection(chosen(), true),
		queueSongs: () => queueSongs(chosen()),
		exit: () => {
			if (importing) stopImport()
			selecting = false
		},
		paged: true,
	})
	view.append(results)
	function checkbox(song) {
		const box = document.createElement('input')
		box.type = 'checkbox'
		box.setAttribute('aria-label', '选择 ' + song.title)
		box.checked = selected.has(song.key)
		box.onchange = () => {
			if (box.checked) selected.set(song.key, song)
			else selected.delete(song.key)
			updateSelection()
		}
		return box
	}
	function stopImport() {
		operation++
		importing = false
		actions.insertBefore(importButton, toggle)
		importButton.hidden = selecting
		importButton.textContent = '批量导入'
		importButton.disabled = !visible.length || selecting
		updateSelection()
	}
	async function importCollection(selection, liked = false) {
		if (importing) return stopImport()
		const answer = liked
			? { index: 0 }
			: await ask(
					selection ? '加入歌单' : '批量导入',
					'<p>' +
						(selection
							? '导入选中的 ' + selection.length + ' 首歌曲'
							: query
								? '导入全部筛选结果'
								: '导入全部歌曲') +
						'，自动匹配 B 站版本，跳过重复和未匹配曲目。</p>' +
						select(
							'目标歌单',
							'index',
							{ ...db.lists.map((list) => list.name), new: '＋ 新建歌单' },
							0,
						),
				)
		if (!answer || id !== viewId) return
		let target = db.lists[answer.index]
		const createNew = answer.index === 'new'
		if (createNew) {
			const data = await ask('新建歌单', input('歌单名称', 'name', item.title))
			const title = data?.name.trim()
			if (!title || id !== viewId) return
			if (db.lists.some((list) => list.name === title))
				return toast('歌单已存在，请选择已有歌单')
			target = { name: title, items: [] }
		}
		if (!target) return
		const ticket = ++operation
		const active = () => ticket === operation && id === viewId
		importing = true
		importButton.disabled = false
		importButton.hidden = false
		if (selection) batch.append(importButton)
		updateSelection()
		try {
			const result = await prepareCatalogImport({
				query: selection ? '' : query,
				readPage: selection
					? async () => ({ items: selection, more: false })
					: readPage,
				active,
				progress: (text) => {
					importButton.textContent = text + ' · 停止'
				},
				match: async (song) => {
					const track = await resolvedTrack(virtual(song), false, true, active)
					if (track?.bvid) return { bvid: track.bvid, value: track }
				},
			})
			if (!result || !active()) return
			if (!result.tracks.length)
				return toast('没有可导入的匹配歌曲，请检查网络或手动选版')
			if (createNew) db.lists.push(target)
			if (!db.lists.includes(target)) return toast('目标歌单已不存在')
			const additions = addItems(target, result.tracks)
			save()
			refreshButtons()
			toast(
				'已导入 ' +
					additions.length +
					' 首到「' +
					target.name +
					'」，跳过 ' +
					(result.total - additions.length) +
					' 首',
			)
		} catch {
			if (active()) toast('导入失败，请刷新列表后重试')
		} finally {
			if (active()) stopImport()
		}
	}
	function renderPager(count) {
		pager.replaceChildren()
		pager.remove()
		if (count <= 1 && !failed) return
		view.append(pager)
		function add(label, target) {
			const active = target === currentPage
			const control = button(
				label,
				() => {
					currentPage = target
					view.scrollTop = 0
					void load()
				},
				active ? 'primary' : '',
			)
			if (active) control.setAttribute('aria-current', 'page')
			control.disabled = active || busy || target < 1 || target > count
			pager.append(control)
		}
		if (count > 1) {
			add('上一页', currentPage - 1)
			const numbers = new Set([
				1,
				2,
				3,
				currentPage - 1,
				currentPage,
				currentPage + 1,
				count - 2,
				count - 1,
				count,
			])
			let previous = 0
			for (const n of [...numbers].sort((a, b) => a - b)) {
				if (n < 1 || n > count) continue
				if (n - previous === 2) add(String(n - 1), n - 1)
				else if (n - previous > 2) pager.append('…')
				add(String(n), n)
				previous = n
			}
			add('下一页', currentPage + 1)
		}
		if (failed) pager.append(button('重试', () => load()))
	}
	function render() {
		const songs = []
		const seen = new Set()
		const first = chunks.get(1)
		// 整份返回的歌单在本地切页，普通接口直接读取指定页。
		const local = query || !first?.more || (total > 0 && total <= pageSize)
		const start = local ? 1 : currentPage
		let chunk
		for (let n = start; chunks.has(n); n++) {
			chunk = chunks.get(n)
			for (const song of chunk.items) {
				if (seen.has(song.key)) continue
				seen.add(song.key)
				songs.push({ ...song, rank: (start - 1) * pageSize + songs.length + 1 })
			}
			if (!local || !chunk.more) break
		}
		const matches = matchingTracks(songs, query)
		const offset = (currentPage - start) * pageSize
		visible = matches.slice(offset, offset + pageSize)
		const count = local
			? Math.ceil(matches.length / pageSize)
			: chunk && !chunk.more
				? currentPage
				: Math.max(
						Math.ceil(total / pageSize),
						currentPage + Number(!!chunk?.more),
					)
		play.disabled = enqueue.disabled = !visible.length
		if (!importing) importButton.disabled = !visible.length || selecting
		play.hidden = enqueue.hidden = selecting
		importButton.hidden = selecting && !importing
		updateSelection()
		const knownTotal =
			total ||
			(chunk && !chunk.more ? (start - 1) * pageSize + songs.length : 0)
		const partial = count > 1 || chunk?.more || total > songs.length
		play.textContent =
			count > 1
				? '播放本页'
				: query
					? '播放结果'
					: partial
						? '播放已加载歌曲'
						: '播放全部'
		status.textContent = [
			stale && '仅缓存',
			query
				? '匹配 ' + matches.length + ' 首'
				: knownTotal && knownTotal + ' 首',
			count > 1 && '第 ' + currentPage + ' 页',
			failed
				? failed + '，请重试'
				: busy
					? '正在加载…'
					: !query && local && !chunk?.more && total > songs.length
						? '平台仅返回部分曲目'
						: selecting
							? '勾选歌曲，翻页保留选择'
							: '点击歌曲匹配 B 站音源',
		]
			.filter(Boolean)
			.join(' · ')
		results.replaceChildren()
		if (visible.length)
			songRows(visible, 0, results, selecting ? checkbox : null)
		else if (!busy && !failed)
			message(results, query ? '未找到匹配歌曲' : '暂无歌曲')
		renderPager(count)
	}
	// 展示和导入共享同一页请求，失败时允许重新读取。
	async function readPage(page) {
		if (pages.has(page)) return pages.get(page)
		const request = chart
			? cachedChart(
					'ranking:' + source + ':' + item.id + ':' + page,
					() => call('chartTracks', source, item.id, page),
					refresh,
				).then((snapshot) => {
					stale ||= snapshot.stale
					return snapshot.data
				})
			: call('popularTracks', source, item.id, page)
		const checked = request.then(async (result) => {
			const previous = await pages.get(page - 1)
			const first = page > 1 ? await pages.get(1) : null
			if (first?.date && result.date && first.date !== result.date) {
				invalidatePage(page)
				throw Error('榜期已变化')
			}
			if (
				previous?.items.length &&
				result.items.length === previous.items.length &&
				result.items.every((song, i) => song.key === previous.items[i].key)
			) {
				invalidatePage(page)
				throw Error('平台重复返回上一页')
			}
			return result
		})
		pages.set(page, checked)
		try {
			return await checked
		} catch (error) {
			pages.delete(page)
			throw error
		}
	}
	function invalidatePage(page) {
		pages.delete(page)
		if (chart) {
			try {
				localStorage.removeItem(
					'ranking:' + source + ':' + item.id + ':' + page,
				)
			} catch {
				/* 存储不可用时仍允许重新请求 */
			}
		}
	}
	function nextRequest() {
		if (!chunks.has(1)) return 1
		if (query || (total > 0 && total <= pageSize)) {
			let n = 1
			while (chunks.get(n)?.more) n++
			if (!chunks.has(n)) return n
		} else if (chunks.get(1).more && !chunks.has(currentPage))
			return currentPage
	}
	async function load() {
		if (busy) return render()
		failed = false
		busy = true
		try {
			let number
			while ((number = nextRequest()) !== undefined) {
				render()
				const result = await readPage(number)
				if (id !== viewId) return

				total = result.total || total
				chunks.set(number, result)
			}
		} catch (error) {
			failed = /重复返回|榜期|超时|网络|请求失败/.test(error.message)
				? error.message
				: '加载失败'
			log.push({
				time: new Date().toISOString(),
				action: 'page',
				kind: diagnosticKind(failed),
			})
			if (log.length > 200) log.shift()
		} finally {
			busy = false
		}
		if (id === viewId) render()
	}
	await load()
}
async function create(items = [], name = '') {
	const data = await ask('新建歌单', input('歌单名称', 'name', name))
	if (!data?.name.trim()) return
	const list = {
		name: data.name.trim(),
		items: unique(items).map((t) => ({ ...t, addedAt: Date.now() })),
	}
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
	appendSongs(db.lists[r.index], items)
}
function addItems(list, items) {
	const liked = list === db.lists[0]
	const id = liked ? favoriteKey : key
	const seen = new Set(list.items.map(id))
	const additions = []
	for (const item of items) {
		if (seen.has(id(item))) continue
		seen.add(id(item))
		additions.push({
			...(liked && item.externalSong ? importedTrack(item.externalSong) : item),
			addedAt: Date.now(),
		})
	}
	if (liked) list.items.unshift(...additions)
	else list.items.push(...additions)
	return additions
}
function appendSongs(list, items) {
	const old = list.items.length
	addItems(list, items)
	save()
	refreshButtons()
	toast('已添加 ' + (list.items.length - old) + ' 首，自动跳过重复曲目')
	if (list === currentList) listPage(list)
}
function likedHeader(list) {
	const info = document.createElement('section')
	info.className = 'liked'
	const seconds = list.items.reduce(
		(sum, track) => sum + (Number(track.duration) || 0),
		0,
	)
	const minutes = Math.floor(seconds / 60)
	const duration =
		minutes >= 60
			? Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟'
			: minutes
				? minutes + ' 分钟'
				: Math.floor(seconds) + ' 秒'
	info.innerHTML =
		'<div class="sleeve" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="' +
		heartPath +
		'"/></svg></div><div class="liked-info"><h1>' +
		esc(list.name) +
		'</h1><small>' +
		list.items.length +
		' 首歌曲' +
		(seconds ? ' · ' + duration : '') +
		'</small></div>'
	view.append(info)
	return tools(info.lastElementChild)
}
function listPage(list) {
	if (!db.lists.includes(list)) return playlists()
	const liked = list === db.lists[0]
	const actions = page(
		liked ? '' : list.name,
		liked ? 'liked' : 'mine',
		0,
		listPage,
		list,
	)
	currentList = list
	const manage = liked ? likedHeader(list) : actions
	manage.append(
		button('整理', async () => {
			const r = await ask(
				'整理歌单',
				(liked ? '' : input('名称', 'name', list.name)) +
					select(
						'顺序',
						'order',
						{
							keep: '当前顺序，可拖动调整',
							title: '按歌名',
							artist: '按歌手',
							reverse: '倒序',
						},
						'keep',
					),
			)
			if (!r) return
			if (r.name?.trim()) list.name = r.name.trim()
			if (r.order === 'reverse') list.items.reverse()
			if (['title', 'artist'].includes(r.order))
				list.items.sort((a, b) =>
					(a[r.order] || '').localeCompare(b[r.order] || '', 'zh-CN'),
				)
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
	if (!liked)
		manage.append(
			button(
				'删除歌单',
				async () => {
					if (
						!(await ask(
							'删除歌单？',
							'确定删除「' + esc(list.name) + '」？此操作无法撤销。',
						))
					)
						return
					const index = db.lists.indexOf(list)
					if (index <= 0) return
					db.lists.splice(index, 1)
					save()
					playlists()
					toast('已删除歌单')
				},
				'danger',
			),
		)
	if (liked && !list.items.length) {
		empty(
			'点击歌曲旁的爱心，就能在这里找到它',
			button('去看看排行榜', () => showChart(), 'primary'),
		)
		refreshButtons()
		return
	}
	showRows(list.items, { list })
}
const states = new Map()
const icons = {
	heart: heartPath,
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
	updateLikedCount()
	const liked = new Set(db.lists[0].items.map(favoriteKey)),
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
	toast('已安排下一首播放')
}
function toggleHeart(t) {
	const list = db.lists[0]
	const index = list.items.findIndex(
		(item) => favoriteKey(item) === favoriteKey(t),
	)
	if (index < 0) addItems(list, [t])
	else list.items.splice(index, 1)
	save()
	if (list === currentList) listPage(list)
	refreshButtons()
	toast(index < 0 ? '已添加到我喜欢' : '已取消收藏')
}
function quick(t, player = false, song) {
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
				const target = song ? virtual(song) : t
				const item =
					target.song?.key.startsWith('external::') && action !== 'download'
						? target
						: await resolvedTrack(target, false, false, () => el.isConnected)
				if (!item || !el.isConnected) return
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
			el.dataset.item = action === 'heart' ? favoriteKey(t) : key(t)
			if (song || t.song) el.dataset.external = songKey(song || t.song)
			el.dataset.action = action
		}
		group.append(el)
	}
	return group
}
const pendingDownloads = new Map()
function cacheOne(t) {
	const id = key(t)
	if (pendingDownloads.has(id)) return pendingDownloads.get(id)
	if (db.downloads.some((item) => key(item) === id)) return true
	const task = cacheTrack(t, id).finally(() => pendingDownloads.delete(id))
	pendingDownloads.set(id, task)
	return task
}
async function cacheTrack(t, id) {
	states.set(id, 'pending')
	refreshButtons()
	try {
		await call('download', t, db.quality, db.repairs[favoriteKey(t)])
		db.downloads = unique([...db.downloads, t])
		states.delete(id)
		save()
		if (visits[cursor]?.render === downloads) void downloads()
		if (db.cacheLimit) await trimCache()
		toast(
			db.downloads.some((item) => key(item) === id)
				? '已下载到本地音乐'
				: '已超出缓存上限，未保留该歌曲',
		)
		return db.downloads.some((item) => key(item) === id)
	} catch (err) {
		states.set(id, 'failed')
		toast(err)
		return false
	} finally {
		refreshButtons()
	}
}
async function setupLike(t, el) {
	const owner = user
	if (!user || !t.bvid) {
		paint(el, 'like', '请先登录 B 站后点赞', false, true)
		return
	}
	paint(el, 'like', '正在读取点赞状态', false, true)
	try {
		let liked = await call('liked', t.bvid)
		if (user !== owner || !el.isConnected) return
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
				if (user === owner) update()
			}
		}
	} catch {
		if (user !== owner || !el.isConnected) return
		paint(el, 'like', '重新获取点赞状态')
		el.onclick = () => setupLike(t, el)
	}
}
function selectionBar({
	selected,
	visible,
	identify,
	active,
	busy = () => false,
	toggle,
	render,
	addSongs,
	collectSongs,
	queueSongs,
	exit,
	paged = false,
}) {
	const count = document.createElement('strong')
	count.setAttribute('aria-live', 'polite')
	const allSelected = () =>
		visible().every((song) => selected.has(identify(song)))
	const selectAll = button('', () => {
		const clear = allSelected()
		for (const song of visible()) {
			if (clear) selected.delete(identify(song))
			else selected.set(identify(song), song)
		}
		render()
	})
	const toList = button('加入歌单', addSongs)
	const collect = button('收藏', collectSongs)
	collect.title = '收藏到我喜欢'
	collect.hidden = !collectSongs
	const enqueue = button('加入播放队列', queueSongs)
	const batch = tools(
		view,
		count,
		selectAll,
		toList,
		collect,
		enqueue,
		button('清空选择', () => {
			selected.clear()
			render()
		}),
		button('退出批量', () => {
			exit()
			selected.clear()
			render()
		}),
	)
	batch.classList.add('song-selection')
	batch.hidden = true
	function update() {
		batch.hidden = !active()
		toggle.hidden = active()
		toggle.disabled = busy() || !visible().length
		count.textContent = '已选 ' + selected.size + ' 首'
		selectAll.disabled = !visible().length
		selectAll.textContent =
			visible().length && allSelected()
				? paged
					? '取消本页全选'
					: '取消全选'
				: paged
					? '全选本页'
					: '全选'
		toList.disabled = collect.disabled = busy() || !selected.size
		enqueue.disabled = !selected.size
	}
	return { batch, update }
}
function smartPage(mode = 0) {
	page('', 'local', 1, smartPage, mode)
	const bar = tools(view)
	const { days, minimum, query } = db.smartFilter
	smartNames.forEach((name, i) =>
		bar.append(button(name, () => smartPage(i), i === mode ? 'primary' : '')),
	)
	bar.append(
		button('筛选', async () => {
			const answer = await ask(
				'智能歌单筛选',
				input('歌名或歌手', 'query', query) +
					input('时间范围（天）', 'days', days, 'number') +
					input('最近常听至少几次', 'minimum', minimum, 'number'),
			)
			if (!answer) return
			if (
				![+answer.days, +answer.minimum].every(
					(n) => Number.isInteger(n) && n > 0 && n <= 36500,
				)
			)
				return toast('请输入 1 到 36500 之间的整数')
			db.smartFilter = {
				days: +answer.days,
				minimum: +answer.minimum,
				query: answer.query.trim(),
			}
			save()
			smartPage(mode)
		}),
	)
	const library = db.lists.flatMap((list) =>
		list.items.map((t) => ({
			track: t,
			id: favoriteKey(t),
			added: t.addedAt || 0,
			text: t.title + ' ' + t.artist,
		})),
	)
	const history = db.history.map((r) => ({
		id: favoriteKey(r.t),
		date: r.date,
	}))
	const rows = smartTracks(library, history, mode, days, minimum, query)
	message(
		view,
		[
			[
				'近 ' + days + ' 天添加（旧库无日期的歌曲除外）',
				'没有播放记录',
				'近 ' + days + ' 天播放至少 ' + minimum + ' 次',
				'超过 ' + days + ' 天未听',
			][mode],
			query,
			rows.length + ' 首',
		]
			.filter(Boolean)
			.join(' · '),
	)
	showRows(rows.map((r) => r.track))
}
function showRows(items, options = {}) {
	const { list, offline } = options
	if (!items.length) {
		empty(offline ? '还没有缓存歌曲' : list ? '歌单里还没有歌曲' : '暂无曲目')
		return
	}
	const chosen = new Map()
	let selecting = false
	let renderSelection
	let visible = items
	const rows = []
	let visibleIndices = items.map((_, i) => i)
	if (list)
		songFilter(view, (query) => {
			visible = matchingTracks(items, query)
			const matches = new Set(visible)
			visibleIndices = []
			chosen.clear()
			rows.forEach((el, i) => {
				el.hidden = !matches.has(items[i])
				if (!el.hidden) visibleIndices.push(i)
				el.draggable = !query
				el.querySelector('input').checked = false
			})
			actions.firstChild.textContent = query ? '播放结果' : '播放全部'
			for (const button of actions.children) button.disabled = !visible.length
			notice.hidden = !!visible.length
			renderSelection()
		})
	const notice = document.createElement('p')
	notice.hidden = true
	notice.textContent = '未找到匹配歌曲'
	const batch = () =>
		chosen.size ? items.filter((_, i) => chosen.has(i)) : visible
	const actions = tools(
		view,
		button('播放全部', () => playSet(batch()), 'primary'),
		button('加入歌单', () => add(batch())),
		button('缓存', () => download(batch())),
		button('加入队列', enqueue),
	)
	if (user) actions.append(button('同步收藏', () => favorite(batch())))
	function enqueue() {
		const tracks = batch()
		db.queue = listQueue(
			[...db.queue, ...tracks],
			current ?? db.queue[db.index] ?? tracks[0],
			key,
		)
		save()
		toast('已加入队列')
	}
	if (list) {
		const toggle = button('批量选择', () => {
			selecting = true
			renderSelection()
		})
		actions.append(toggle)
		const remove = button('移除选中', async () => {
			if (!chosen.size || !(await ask('移除选中曲目？', chosen.size + ' 首')))
				return
			list.items = items.filter((_, i) => !chosen.has(i))
			save()
			listPage(list)
		})
		const controls = selectionBar({
			selected: chosen,
			visible: () => visibleIndices,
			identify: (i) => i,
			active: () => selecting,
			toggle,
			render: () => renderSelection(),
			addSongs: () => add(batch()),
			collectSongs:
				list === db.lists[0] ? null : () => appendSongs(db.lists[0], batch()),
			queueSongs: enqueue,
			exit: () => {
				selecting = false
			},
		})
		controls.batch.classList.add('batch')
		const play = button('播放选中', () => playSet(batch()), 'primary')
		const cache = button('缓存', () => download(batch()))
		controls.batch.append(play, cache, remove)
		renderSelection = (syncRows = true) => {
			controls.update()
			actions.hidden = selecting
			actions.classList.toggle('batch', !selecting)
			play.disabled = cache.disabled = remove.disabled = !chosen.size
			if (!syncRows) return
			rows.forEach((row, i) => {
				row.querySelector('input').checked = chosen.has(i)
				row.draggable = !selecting && visible === items
			})
		}
	}
	actions.classList.add('batch')
	if (list) view.append(notice)
	items.forEach((t, i) => {
		const el = document.createElement('div')
		el.className = 'row'
		const content =
			'<small>' +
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
			if (e.target.checked) chosen.set(i, t)
			else chosen.delete(i)
			if (list) {
				const entering = !selecting
				selecting = true
				return renderSelection(entering)
			}
			actions.firstChild.textContent = chosen.size
				? '播放选中 ' + chosen.size
				: visible === items
					? '播放全部'
					: '播放结果'
		}
		const title = el.querySelector('button')
		if (options.playCounts)
			title
				.querySelector('small')
				.append(' · ' + options.playCounts.get(key(t)) + ' 次')
		title.title = [t.title, t.videoTitle !== t.title && t.videoTitle, t.artist]
			.filter(Boolean)
			.join(' · ')
		title.onclick = () =>
			selecting
				? el.querySelector('input').click()
				: playSet(visible, visible === items ? i : visible.indexOf(t))
		el.append(
			quick(t),
			button('···', () => trackMenu(t, i, items, options)),
		)
		if (offline)
			el.append(
				button('导出', () =>
					call('export', t, cachedLyrics(t, db.lyrics[key(t)])?.lrc),
				),
			)
		if (list) {
			rows.push(el)
			el.draggable = true
			el.ondragstart = (e) =>
				e.dataTransfer.setData('application/x-track', String(i))
			el.ondragover = (e) => e.preventDefault()
			el.ondrop = (e) => {
				e.preventDefault()
				if (!el.draggable) return
				const from = e.dataTransfer.getData('application/x-track')
				if (!/^\d+$/.test(from) || Number(from) >= items.length) return
				items.splice(i, 0, items.splice(Number(from), 1)[0])
				save()
				listPage(list)
			}
		}
		view.append(el)
	})
	refreshButtons()
}
async function trackMenu(t, i, items, { list, offline }) {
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
	if (offline) {
		options.pin = db.pinned.includes(key(t)) ? '取消离线保护' : '保护离线内容'
		if (!db.pinned.includes(key(t))) options.erase = '删除本机缓存'
	}
	const r = await ask(
		t.title,
		'<p>' +
			esc(t.videoTitle || t.bvid || '播放时匹配音源') +
			'</p>' +
			select('操作', 'action', options, 'next'),
	)
	if (!r) return
	if (!t.bvid && !['delete', 'edit', 'add', 'next'].includes(r.action)) {
		t = await resolvedTrack(t)
		if (!t) return
	}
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
		case 'pin':
			db.pinned = db.pinned.includes(key(t))
				? db.pinned.filter((k) => k !== key(t))
				: [...db.pinned, key(t)]
			save()
			return toast(db.pinned.includes(key(t)) ? '已保护离线内容' : '已取消保护')
		case 'erase':
			await call('remove', t)
			db.downloads = db.downloads.filter((row) => key(row) !== key(t))
			save()
			refreshButtons()
			if (visits[cursor]?.render === downloads) return downloads()
			return
		case 'next':
			return insertNext(t)
		case 'delete':
			if (list.items !== items || items[i] !== t)
				return toast('歌单已变化，请重新选择')
			items.splice(i, 1)
			break
		case 'edit': {
			const d = await ask(
				'修改曲目信息',
				input('歌名', 'title', t.title) + input('歌手', 'artist', t.artist),
			)
			if (d?.title.trim()) {
				if (list.items !== items || items[i] !== t)
					return toast('歌单已变化，请重新选择')
				Object.assign(t, { title: d.title.trim(), artist: d.artist.trim() })
				if (t.song && !t.bvid) {
					t.song.title = t.title
					t.song.artists = t.artist.split(' / ').filter(Boolean)
					t.song.key = externalSongKey(t.song)
				}
				if (current === t) refreshCurrent()
			}
			break
		}
	}
	save()
	listPage(list)
}
async function favorite(items) {
	if (items.some((t) => !t.bvid)) return toast('请先选择已匹配音源的歌曲')
	if (!user) return toast('请先登录 B 站')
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
function chartTabs(active, playlists = false) {
	const tabs = document.createElement('div')
	tabs.className = playlists ? 'chart-tabs playlist-tabs' : 'chart-tabs'
	tabs.setAttribute('role', 'group')
	tabs.setAttribute('aria-label', playlists ? '歌单平台' : '榜单平台')
	for (const source of playlistSources) {
		const tab = button('', () => {
			if (playlists) return popular(source.id)
			return showChart(source.id)
		})
		tab.dataset.source = source.id
		tab.setAttribute('aria-pressed', String(active === source.id))
		tab.innerHTML =
			'<b>' +
			source.name +
			'</b><span>' +
			(playlists ? '热门歌单 · 播放量 ↓' : '排行榜') +
			'</span><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 19V9m5 10V4m6 15V7m5 12v-6"/></svg></i>'
		tabs.append(tab)
	}
	view.append(tabs)
	return tabs
}
let selectionId = 0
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
async function resolvedTrack(
	item,
	choose = false,
	automatic = false,
	active = () => true,
) {
	if (item.bvid) return item
	const song = item.song
	const id = songKey(song)
	if (!choose && selectedVersions.has(id)) return selectedVersions.get(id)
	const choices = await call('chartMatches', song)
	if (!active()) return
	if (!choose && selectedVersions.has(id)) return selectedVersions.get(id)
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
		if (!answer || !active()) return
		selected = choices[answer.index]
	}
	const track = { ...selected.track, external: true }
	if (id.startsWith('external::')) track.externalSong = { ...song, key: id }
	selectedVersions.set(id, track)
	for (const el of document.querySelectorAll('[data-external]'))
		if (
			el.dataset.external === id &&
			!(id.startsWith('external::') && el.dataset.action === 'heart')
		)
			el.dataset.item = key(track)
	refreshButtons()
	return track
}
function songRows(songs, start = 0, parent = view, checkbox) {
	for (const song of songs.slice(start)) {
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
			const id = viewId,
				selection = ++selectionId
			const active = () =>
				selection === selectionId && id === viewId && row.isConnected
			label.textContent = '正在匹配 B 站…'
			try {
				const track = await resolvedTrack(
					force ? { song } : virtual(song),
					force,
					false,
					active,
				)
				if (!track || !active()) return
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
		const cover = row.querySelector('img')
		if (cover)
			cover.onerror = () => {
				cover.outerHTML = art(null)
			}
		const dur = document.createElement('small')
		dur.textContent = song.duration
			? time(Math.floor(song.duration / 1000))
			: '—'
		row.append(info, dur)
		if (checkbox) {
			const box = checkbox(song)
			row.prepend(box)
			info.onclick = () => box.click()
			parent.append(row)
			continue
		}
		if (!song.video) row.append(button('选版本', () => choose(true)))
		const q = quick(virtual(song), false, song)
		row.append(
			q,
			button('···', async () => {
				const track = await resolvedTrack(
					virtual(song),
					false,
					false,
					() => row.isConnected,
				)
				if (track && row.isConnected) await trackMenu(track, 0, [track], {})
			}),
		)
		parent.append(row)
	}
	refreshButtons()
}

const chartRequests = new Map()
async function cachedChart(key, load, refresh = false) {
	if (chartRequests.has(key)) return chartRequests.get(key)
	const request = (async () => {
		let old
		try {
			old = JSON.parse(localStorage.getItem(key))
		} catch {
			old = null
		}
		const rows = Array.isArray(old?.data) ? old.data : old?.data?.items
		if (
			!Array.isArray(rows) ||
			!rows.length ||
			!Number.isFinite(old?.time) ||
			old.time > Date.now() ||
			Date.now() - old.time > 7 * 86400000
		)
			old = null
		if (old && !refresh && Date.now() - old.time < 900000) return old
		try {
			const data = await load()
			if (!data?.length && !data?.items?.length) throw Error('没有榜单数据')
			const result = { data, time: Date.now() }
			try {
				localStorage.setItem(key, JSON.stringify(result))
			} catch {
				/* 空间不足时仍展示实时结果 */
			}
			return result
		} catch (error) {
			if (!old) throw error
			return { ...old, stale: true }
		}
	})()
	chartRequests.set(key, request)
	try {
		return await request
	} finally {
		chartRequests.delete(key)
	}
}
let lastChart = 'qq'
function showChart(source = lastChart, refresh = false) {
	lastChart = source
	const bar = page('', 'library', 0, showChart, source)
	const id = viewId
	bar.append(button('刷新', () => showChart(source, true)))
	const tabs = chartTabs(source)
	const status = message(view, '正在读取排行榜…')
	status.setAttribute('role', 'status')
	for (const platform of playlistSources) {
		const tab = tabs.querySelector('[data-source="' + platform.id + '"] span')
		const active = platform.id === source
		void cachedChart(
			'charts:' + platform.id,
			() => call('charts', platform.id),
			active && refresh,
		)
			.then(({ data, stale }) => {
				if (id !== viewId) return
				tab.textContent = data.length + ' 个榜单' + (stale ? ' · 仅缓存' : '')
				if (!active) return
				status.remove()
				for (const [group, entries] of Object.entries(
					Object.groupBy(data, (v) => v.author || platform.name + '排行榜'),
				)) {
					const title = document.createElement('h2')
					title.className = 'collection-heading'
					title.textContent = group
					view.append(title)
					const grid = cardGrid()
					grid.classList.add('popular-grid', 'rank-grid')
					for (const item of entries) {
						const note = [item.date, item.count > 0 && item.count + ' 首']
							.filter(Boolean)
							.join(' · ')
						card(
							grid,
							item,
							item.title,
							note,
							() => platformPlaylist(source, item, 'chart'),
							collectionIcon,
						)
					}
				}
			})
			.catch(() => {
				if (id !== viewId) return
				tab.textContent = '暂不可用'
				if (!active) return
				status.remove()
				empty(
					platform.name + '排行榜暂不可用',
					button('重试', () => showChart(source, true)),
				)
			})
	}
}

function closeHistory() {
	$('keywords').hidden = true
	$('keyword').setAttribute('aria-expanded', 'false')
}

function setupHistory() {
	const form = $('search'),
		field = $('keyword'),
		popup = $('keywords'),
		items = $('recentItems')
	function showHistory(query = '') {
		const term = query.trim().toLowerCase()
		const recent = (db.searchHistory || []).filter((value) =>
			value.toLowerCase().includes(term),
		)
		if (!recent.length) return closeHistory()
		items.replaceChildren()
		for (const value of recent) {
			const row = document.createElement('div')
			row.className = 'recent-item'
			const choose = button(
				'',
				() => {
					field.value = value
					form.requestSubmit()
				},
				'recent-query',
			)
			choose.title = value
			choose.innerHTML =
				'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l3 2"/></svg>'
			const label = document.createElement('span')
			if (term) {
				const at = value.toLowerCase().indexOf(term)
				const match = document.createElement('mark')
				match.textContent = value.slice(at, at + term.length)
				label.append(value.slice(0, at), match, value.slice(at + term.length))
			} else label.textContent = value
			choose.append(label)
			const remove = button(
				'',
				() => {
					db.searchHistory = db.searchHistory.filter((s) => s !== value)
					save()
					row.remove()
					if (!items.childElementCount) {
						closeHistory()
					}
					if (document.activeElement !== field) {
						field.focus()
						showHistory(query)
					}
				},
				'recent-remove',
			)
			remove.innerHTML =
				'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>'
			remove.setAttribute('aria-label', '删除搜索记录 ' + value)
			row.append(choose, remove)
			items.append(row)
		}
		items.scrollTop = 0
		popup.hidden = false
		field.setAttribute('aria-expanded', 'true')
	}
	field.onfocus = (e) => {
		if (!popup.contains(e.relatedTarget)) showHistory()
	}
	field.onclick = () => {
		if (popup.hidden) showHistory(field.value)
	}
	field.oninput = () => showHistory(field.value)
	$('clearKeywords').onclick = async () => {
		closeHistory()
		if (!(await ask('清空搜索历史？', '清空后将无法恢复。'))) return
		db.searchHistory = []
		items.replaceChildren()
		save()
		field.focus()
	}
	form.addEventListener('focusout', (e) => {
		if (!form.contains(e.relatedTarget)) closeHistory()
	})
	popup.onmousedown = (e) => {
		if (!e.target.closest('button') || e.target.closest('.recent-remove'))
			e.preventDefault()
	}
	form.onkeydown = (e) => {
		if (e.isComposing) return
		if (e.key === 'Escape' && !popup.hidden) {
			e.preventDefault()
			field.focus()
			closeHistory()
			return
		}
		if (
			e.target === $('searchKind') ||
			!['ArrowDown', 'ArrowUp'].includes(e.key)
		)
			return
		if (popup.hidden && e.target === field) showHistory(field.value)
		if (popup.hidden) return
		e.preventDefault()
		const buttons = [field, ...items.querySelectorAll('.recent-query')]
		const i = Math.max(0, buttons.indexOf(e.target))
		buttons[
			(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
		].focus()
	}
	return () => {
		if (document.activeElement === field) showHistory()
		else field.focus()
		field.select()
	}
}

function setSearchKind(kind) {
	$('searchKind').value = kind
	$('keyword').placeholder =
		kind === 'playlist' ? '输入歌单名称' : '歌名、BV 号或链接'
	$('keyword').setAttribute(
		'aria-label',
		kind === 'playlist' ? '搜索歌单' : '搜索音乐',
	)
}
function playlistResults(q, n, id) {
	const columns = document.createElement('div')
	columns.className = 'playlist-columns'
	view.append(columns)
	const sections = playlistSources.map(({ id: source, name }) => {
		const panel = document.createElement('section')
		panel.className = 'search-group'
		const title = document.createElement('h2')
		title.className = 'collection-heading'
		title.textContent = name
		panel.append(title)
		const results = document.createElement('div')
		panel.append(results)
		columns.append(panel)
		return { source, results, more: false }
	})
	async function load(group) {
		const { source, results } = group
		results.replaceChildren()
		const status = message(results, '正在搜索歌单…')
		status.setAttribute('role', 'status')
		try {
			const { items, more } = await call('playlistSearch', source, q, n)
			if (viewId !== id) return
			group.more = more
			if (items.length) {
				status.remove()
				playlistCards(results, source, items, { q, n })
			} else status.textContent = '本页没有匹配的歌单'
		} catch {
			if (viewId !== id) return
			status.textContent = '暂时无法搜索该平台'
			results.append(button('重试', () => load(group)))
		}
		updatePager()
	}
	function updatePager() {
		paginate(
			n,
			sections.some((g) => g.more),
			(p) => search(q, p, 'playlist'),
		)
	}
	updatePager()
	for (const group of sections) void load(group)
}
async function search(q, n = 1, source = 'all', literal = false) {
	q = q.trim()
	if (!q) return
	const link =
		!literal &&
		source !== 'playlist' &&
		/BV[a-z0-9]{10}|b23\.tv\/|(?:^|\/)av\d+/i.test(q)
	if (link) source = 'bilibili'
	page('搜索结果', null, null, search, q, n, source, literal)
	const id = viewId
	setSearchKind(source === 'playlist' ? 'playlist' : 'music')
	$('keyword').value = q
	db.searchHistory = [
		q,
		...(db.searchHistory || []).filter((s) => s !== q),
	].slice(0, 16)
	save()
	if (!link) {
		const filters = tools(view)
		filters.classList.add('genres')
		for (const [name, text] of Object.entries({
			...searchNames,
			playlist: '歌单',
		})) {
			const el = button(text, () => search(q, 1, name, literal))
			el.setAttribute('aria-pressed', String(name === source))
			filters.append(el)
		}
	}
	if (source === 'playlist') return playlistResults(q, n, id)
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
		paginate(n, more, (p) => search(q, p, source, literal))
		if (!songs.length && !users.length)
			return empty(
				failed.length
					? '搜索服务暂不可用'
					: source === 'up' || source === 'bilibili'
						? '未找到结果，B 站可能限制匿名搜索，请登录后重试'
						: '未找到匹配结果',
				button('重新搜索', () => search(q, n, source, literal)),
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
			paginate(n, false, (p) => search(q, p, source, literal))
			status.remove()
			empty(
				'搜索失败，请检查网络后重试',
				button('重试', () => search(q, n, source, literal)),
			)
		}
	}
}
async function browse(kind, target, n = 1, title, parent = kind, synced) {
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
	const paged = ['up', 'following'].includes(kind)
	const batchSize = 40
	let result
	try {
		const load = async (pageNumber, progress) => {
			const data = new Map()
			for (let i = pageNumber; ; i++) {
				if (v !== viewId) throw Error('页面已切换')
				if (progress) progress.textContent = '同步中 · 第 ' + i + ' 页'
				const page = await call('browse', kind, id, i, !!progress)
				const items = Array.isArray(page) ? page : page.items
				if (!Array.isArray(items)) throw Error('无效列表')
				const size = data.size
				for (const item of items)
					data.set(item.kind ? item.kind + ':' + item.id : key(item), item)
				if (!page.more) break
				if (size === data.size) throw Error('重复分页')
			}
			return [...data.values()]
		}
		result = synced
			? paged
				? synced
				: synced.slice((n - 1) * batchSize, n * batchSize)
			: await load(n)
		if (v !== viewId) return
		const sync = button(
			'同步',
			async () => {
				if (sync.disabled) return
				sync.disabled = true
				sync.textContent = '同步中…'
				try {
					const fresh = await load(1, sync)
					if (v !== viewId) return
					await browse(kind, target, 1, title, parent, fresh)
					toast(
						'同步成功 · ' + fresh.length + ' 项' + (paged ? '（首页）' : ''),
					)
				} catch {
					if (v === viewId)
						toast('同步失败，已保留原数据，请检查网络和登录状态')
				} finally {
					sync.disabled = false
					sync.textContent = '同步'
				}
			},
			'sync-bili',
		)
		bar.append(sync)
	} catch {
		if (v === viewId) {
			paginate(n, false, (p) => browse(kind, target, p, title, parent))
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
	const snapshot = synced && !paged ? synced : null
	paginate(
		n,
		snapshot
			? n * batchSize < snapshot.length
			: result.length && !['fav', 'later'].includes(kind),
		(p) => browse(kind, target, p, title, parent, snapshot),
	)
	if (!result.length) return empty('暂无内容')
	if (!result[0]?.kind) return showRows(result)
	const grid = cardGrid()
	if (kind === 'following') grid.classList.add('people')
	for (const item of result)
		card(
			grid,
			item,
			item.title,
			'',
			() => browse(item.kind, item.id, 1, item.title, parent),
			kind === 'subs' ? collectionIcon : undefined,
		)
}
let cancelCache = false,
	caching = false
async function download(items) {
	if (caching) return toast('已有缓存任务正在进行')
	caching = true
	cancelCache = false
	let failed = 0
	const batch = items.slice()
	try {
		for (const [i, t] of batch.entries()) {
			if (cancelCache) break
			toast('正在缓存 ' + (i + 1) + ' / ' + batch.length)
			try {
				const track = await resolvedTrack(t, false, false, () => !cancelCache)
				if (cancelCache) break
				if (!track || !(await cacheOne(track))) failed++
			} catch {
				failed++
			}
		}
	} finally {
		caching = false
		$('stopCache')?.remove()
	}
	toast((cancelCache ? '已停止' : '缓存完成') + '，失败 ' + failed + ' 首')
}
async function reconcileDownloads() {
	const before = db.downloads
	if (!before.length) return
	const valid = new Set((await call('offline', before)).map(key))
	// 只移除本轮检查中确实缺失的记录，不让旧结果写回已删除的缓存。
	const missing = new Set(before.filter((t) => !valid.has(key(t))))
	if (!missing.size) return
	db.downloads = db.downloads.filter((t) => !missing.has(t))
	refreshButtons()
	save()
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
	try {
		await reconcileDownloads()
		if (id === viewId) showRows(db.downloads, { offline: true })
	} catch {
		if (id === viewId) empty('无法读取本机缓存', button('重试', downloads))
	}
}
function historyPage(ranking = false, recent = false) {
	const bar = page(
		ranking ? '播放排行' : recent ? '最近播放' : '',
		recent ? 'recent' : 'local',
		2,
		historyPage,
		ranking,
		recent,
	)
	if (!db.history.length) return empty('还没有播放记录')
	bar.append(
		button('清空记录', async () => {
			if (await ask('清空本机听歌记录？', '')) {
				record = null
				db.history = []
				save()
				historyPage(false, recent)
			}
		}),
	)
	const latest = new Map()
	const count = new Map(),
		days = new Map()
	let seconds = 0
	for (const r of db.history) {
		latest.delete(key(r.t))
		latest.set(key(r.t), r.t)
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
	const tracks = Array.from(latest.values()).reverse()
	bar.append(
		button(ranking ? '按时间查看' : '播放排行', () =>
			historyPage(!ranking, recent),
		),
	)
	if (ranking) tracks.sort((a, b) => count.get(key(b)) - count.get(key(a)))
	showRows(tracks, { playCounts: ranking ? count : null })
}
let loadingImport = false
async function startImport() {
	if (session) return review()
	if (loadingImport) return toast('正在读取歌单，请稍候')
	const r = await ask(
		'导入外部歌单',
		input('网易云音乐或 QQ 音乐歌单链接', 'link'),
	)
	if (!r?.link) return
	const id = viewId
	loadingImport = true
	try {
		const { playlist, tracks } = await call('playlist', r.link)
		session = { playlist, tracks, excluded: new Set() }
	} finally {
		loadingImport = false
	}
	if (id !== viewId) {
		if ($('import')) $('import').textContent = '继续导入'
		return toast('歌单已读取，请在「我的歌单」中继续导入')
	}
	review()
}
function importedTrack(song) {
	return {
		title: song.title,
		artist: song.artists.join(' / '),
		cover: song.coverUrl,
		duration: song.duration / 1000,
		song: {
			...song,
			key: song.key?.startsWith('external::')
				? song.key
				: externalSongKey(song),
		},
	}
}
function review() {
	if (!session) return playlists()
	const s = session
	const bar = page(s.playlist.title, 'mine', 0, review)
	const boxes = []
	const toggle = button('清空选择', () => {
		const clear = !s.excluded.size
		s.excluded.clear()
		boxes.forEach((box, index) => {
			box.checked = !clear
			if (clear) s.excluded.add(index)
		})
		update()
	})
	function commit(liked) {
		if (session !== s) return
		const items = importSelection(s.tracks, s.excluded).map(importedTrack)
		if (!items.length) return toast('请先选择歌曲')
		session = null
		if (liked) {
			appendSongs(db.lists[0], items)
			return listPage(db.lists[0])
		}
		const list = {
			name: s.playlist.title,
			items: items.map((t) => ({ ...t, addedAt: Date.now() })),
		}
		db.lists.push(list)
		save()
		listPage(list)
		toast('已导入 ' + items.length + ' 首歌曲，播放时匹配音源')
	}
	const submit = button('新建歌单并导入', () => commit(false), 'primary')
	const liked = button('导入我喜欢', () => commit(true))
	liked.id = 'externalLiked'
	submit.id = 'externalSave'
	toggle.id = 'externalToggle'
	bar.append(
		toggle,
		liked,
		submit,
		button('放弃', async () => {
			if (!(await ask('放弃本次导入？', '')) || session !== s) return
			session = null
			playlists()
		}),
	)
	const status = message(view, '')
	function update() {
		const count = s.tracks.length - s.excluded.size
		toggle.textContent = s.excluded.size ? '全选' : '清空选择'
		liked.disabled = submit.disabled = !count
		status.textContent =
			'已选 ' +
			count +
			' / ' +
			s.tracks.length +
			' · 只保存歌曲信息，播放时匹配音源。重复歌曲将合并。' +
			(s.tracks.length < s.playlist.trackCount
				? '平台仅返回 ' +
					s.tracks.length +
					'/' +
					s.playlist.trackCount +
					' 首。'
				: '')
	}
	s.tracks.forEach((song, index) => {
		const row = document.createElement('label')
		row.className = 'row'
		row.innerHTML =
			'<input type="checkbox">' +
			art({ cover: song.coverUrl }) +
			'<div class="grow"><b>' +
			esc(song.title) +
			'</b><small>' +
			esc(song.artists.join(' / ')) +
			'</small></div><small>' +
			time(song.duration / 1000) +
			'</small>'
		const box = row.querySelector('input')
		box.checked = !s.excluded.has(index)
		box.onchange = () => {
			if (box.checked) s.excluded.delete(index)
			else s.excluded.add(index)
			update()
		}
		boxes.push(box)
		view.append(row)
	})
	update()
}
let current,
	playWhenReady = false,
	audio = new Audio(),
	context,
	filters = [],
	volumeNode,
	normalizeNode,
	record,
	requestId = 0,
	actualQuality = '',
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
let lastTitleContrast
function syncTitleContrast() {
	const dark = db.dark || document.body.classList.contains('expanded')
	if (lastTitleContrast === dark) return
	lastTitleContrast = dark
	void call('titleContrast', dark)
}
function applySound() {
	$('quality').title =
		'选择音质 · 首选' +
		qualities[db.quality] +
		(actualQuality ? ' · 当前' + actualQuality : '')
	syncTitleContrast()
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
	syncTitleContrast()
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

function refreshCurrent() {
	const detail = $('detail').textContent
	showTrack(current)
	$('detail').textContent = detail
	navigator.mediaSession.metadata = new MediaMetadata({
		title: current.title,
		artist: current.artist,
		album: current.album || '',
	})
	void panel(pane)
}
async function confirmCoverDownload(event, t) {
	event.preventDefault()
	if (leaveScreensaver || !current || current !== t || !t.cover) return
	const confirmed = await ask(
		'下载当前封面图片？',
		'<p>保存「' + esc(t.title) + '」的封面图片。</p>',
	)
	if (confirmed) await call('saveCover', t).catch(toast)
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
		'</button><h3><button id="trackTitle" title="搜索：' +
		esc(t.title) +
		'">' +
		esc(t.title) +
		'</button></h3><button id="author"></button><small id="detail"></small><div class="track-actions"><button id="thumb"></button><button id="collect"></button></div>'
	$('trackTitle').onclick = () => {
		if (!t.title?.trim()) return
		expandPlayer(false)
		// 歌名中的 BV 号也作为搜索词，避免跳到单个视频。
		void search(t.title, 1, 'all', true)
	}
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
	const sleeve = $('sleeve')
	if (window.player.windows) {
		sleeve.oncontextmenu = (event) => void confirmCoverDownload(event, t)
		sleeve.title = '单击进入全屏歌词屏保，右键保存封面图片'
		sleeve.setAttribute('aria-label', sleeve.title)
		sleeve.onclick = enterScreensaver
	} else sleeve.onclick = flipPlayer
	$('collect').onclick = () => add([t])
}

let leaveScreensaver
async function enterScreensaver() {
	if (
		leaveScreensaver ||
		!current ||
		!document.body.classList.contains('expanded')
	)
		return
	const stage = $('panel')
	const originalPane = pane
	const controller = new AbortController()
	const capture = { capture: true, passive: false, signal: controller.signal }
	const center = () =>
		requestAnimationFrame(() =>
			$('lyric' + lastLine)?.scrollIntoView({ block: 'center' }),
		)
	function leave(input) {
		if (controller.signal.aborted) return
		input?.preventDefault()
		input?.stopImmediatePropagation()
		controller.abort()
		const restore = async () => {
			document.body.classList.remove('immersive')
			if (document.fullscreenElement === stage)
				await document.exitFullscreen().catch(toast)
			if (pane !== originalPane) void panel(originalPane)
			$('sleeve')?.focus({ preventScroll: true })
			center()
			leaveScreensaver = undefined
		}
		void fade(restore)
	}
	// 用同一块遮罩包住原生全屏切换和歌词重新定位，保持播放器节点不变。
	async function fade(change) {
		if (
			!stage.animate ||
			window.matchMedia('(prefers-reduced-motion: reduce)').matches
		)
			return change()
		const mask = document.createElement('div')
		mask.className = 'stage-curtain'
		stage.append(mask)
		try {
			await mask.animate([{ opacity: 0 }, { opacity: 1 }], {
				duration: 135,
				easing: 'ease-out',
			}).finished
			await change()
			await new Promise((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(resolve)),
			)
			await mask.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: 200,
				easing: 'ease-in-out',
			}).finished
		} finally {
			mask.remove()
		}
	}
	leaveScreensaver = leave
	// 在封面 click 的捕获阶段之后注册，进入的那次点击不会触发退出。
	for (const type of ['pointerdown', 'click', 'contextmenu', 'keydown'])
		window.addEventListener(type, leave, capture)
	window.addEventListener('wheel', (e) => e.preventDefault(), capture)
	document.addEventListener(
		'fullscreenchange',
		() => {
			if (document.fullscreenElement === stage) center()
			else leave()
		},
		capture,
	)
	try {
		await fade(async () => {
			if (controller.signal.aborted) return
			document.body.classList.add('immersive')
			if (pane !== '歌词') void panel('歌词')
			await stage.requestFullscreen({ navigationUI: 'hide' })
		})
		if (
			controller.signal.aborted &&
			!leaveScreensaver &&
			document.fullscreenElement === stage
		)
			await document.exitFullscreen()
	} catch (error) {
		leave()
		toast(error)
	}
}

function flipPlayer() {
	expandPlayer(!document.body.classList.contains('expanded'))
}

function moveQueued(item, index) {
	const from = db.queue.indexOf(item)
	if (from < 0 || index < 0 || index >= db.queue.length || from === index)
		return
	const playing = db.queue[db.index]
	db.queue.splice(from, 1)
	db.queue.splice(index, 0, item)
	db.index = db.queue.indexOf(playing)
	save()
	openQueue(index)
}
function openQueue(focusIndex) {
	if (dialog.open) return
	const list = $('queueList')
	const editing = Number.isInteger(focusIndex)
	const scroll = list.scrollTop
	let dragged
	list.replaceChildren()
	$('saveQueue').disabled = !db.queue.length
	if (!db.queue.length) message(list, '播放队列为空')
	for (const [index, t] of db.queue.entries()) {
		const entry = document.createElement('div')
		entry.className = 'queue-entry'
		const row = button(
			'',
			() => {
				$('upNext').close()
				void play(index, false, true, db.queue, 1, true).catch(toast)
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
		row.classList.add('queue-song')
		row.draggable = true
		row.title = '点击播放，拖动调整顺序'
		row.ondragstart = (event) => {
			dragged = t
			event.dataTransfer.effectAllowed = 'move'
			event.dataTransfer.setData('text/plain', String(index))
		}
		row.ondragend = () => {
			dragged = undefined
			list.querySelector('.drop-target')?.classList.remove('drop-target')
		}
		entry.ondragover = (event) => {
			if (!dragged) return
			event.preventDefault()
			entry.classList.add('drop-target')
		}
		entry.ondragleave = () => entry.classList.remove('drop-target')
		entry.ondrop = (event) => {
			event.preventDefault()
			if (dragged) moveQueued(dragged, index)
		}
		entry.append(row)
		for (const [action, label, icon, delta] of [
			['up', '上移', '↑', -1],
			['down', '下移', '↓', 1],
			['remove', '移除', '×', 0],
		]) {
			const control = button(
				icon,
				() => (delta ? moveQueued(t, index + delta) : removeQueued(t)),
				'queue-' + action,
			)
			control.title = label
			control.setAttribute('aria-label', label + '「' + t.title + '」')
			control.disabled = !db.queue[index + delta]
			entry.append(control)
		}
		list.append(entry)
	}
	if (!$('upNext').open) $('upNext').showModal()
	if (editing) {
		list.scrollTop = scroll
		list.children[focusIndex]?.scrollIntoView({ block: 'nearest' })
	} else list.querySelector('.active')?.scrollIntoView({ block: 'center' })
}

const idleMini = $('mini').innerHTML
function clearPlayback(resetHistory = true) {
	leaveScreensaver?.()
	if (resetHistory) shuffleHistory.length = 0
	requestId++
	if (current && document.body.classList.contains('expanded'))
		expandPlayer(false)
	current = null
	actualQuality = ''
	applySound()
	playWhenReady = false
	paintPlayback(false)
	record = null
	audio.pause()
	audio.onloadedmetadata = null
	audio.removeAttribute('src')
	audio.load()
	$('mini').disabled = true
	$('mini').innerHTML = idleMini
	$('now').innerHTML = '<img src="icon.png"><h3>BBPlayer</h3>'
	$('ambient').replaceChildren()
	navigator.mediaSession.metadata = null
	resetProgress()
	void panel('歌词')
	if (floating) void call('line', '')
}
function removeQueued(item) {
	const i = db.queue.indexOf(item)
	if (i < 0) return toast('队列已变化，请重新选择')
	const replace = i === db.index
	const auto = !audio.paused || playWhenReady
	db.queue.splice(i, 1)
	if (i < db.index) db.index--
	db.index = Math.max(0, Math.min(db.index, db.queue.length - 1))
	if (replace || !db.queue.length) clearPlayback(!db.queue.length)
	save()
	openQueue(Math.min(i, db.queue.length - 1))
	if (replace && db.queue.length) {
		if (!auto && db.queue[db.index].song?.key.startsWith('external::'))
			return showTrack(db.queue[db.index])
		return play(db.index, false, auto)
	}
}
function resetProgress() {
	$('at').textContent = $('end').textContent = '0:00'
	$('seek').max = 1
	$('seek').value = 0
	$('seek').style.setProperty('--fill', '0%')
}
function playSet(items, i = 0) {
	if (!items[i]) return
	const queue = listQueue(items, items[i], key)
	const index = queue.findIndex((t) => key(t) === key(items[i]))
	return play(index, false, true, queue, 1, true).catch(toast)
}
function setAudioSource(t, res, position) {
	if (res.track && res.track.bvid === t.bvid)
		Object.assign(t, {
			cid: res.track.cid,
			duration: res.track.duration ?? t.duration,
		})
	actualQuality = qualityLabel(res.quality)
	$('detail').textContent = [t.album, actualQuality].filter(Boolean).join(' · ')
	gain = 1
	if (Number.isFinite(res.volume?.measured_i))
		gain = Math.min(2, 10 ** ((-14 - res.volume.measured_i) / 20))
	audio.src = res.src
	applySound()

	audio.onloadedmetadata = () => {
		if (position > 0 && position < audio.duration - 1)
			audio.currentTime = position
	}
}
async function chooseQuality() {
	const answer = await ask(
		'选择音质',
		select('首选音质', 'quality', qualities, db.quality) +
			'<p>在线播放时立即切换，实际音质取决于账号和音源。已缓存的歌曲继续使用离线音频。</p>',
	)
	if (!answer || answer.quality === db.quality) return
	db.quality = answer.quality
	applySound()
	save()
	const t = current
	if (!t || !audio.src || actualQuality === '离线')
		return toast('已保存首选音质，下次在线播放时生效')
	const id = requestId
	const active = () =>
		id === requestId && current === t && db.quality === answer.quality
	$('quality').disabled = true
	try {
		const res = await call('open', playbackSource(t), answer.quality)
		if (!active()) return
		if (res.quality && qualityLabel(res.quality) === actualQuality)
			return toast('当前音源仍为' + actualQuality)
		const playing = !audio.paused
		const position = audio.currentTime
		setAudioSource(t, res, position)
		if (playing) await audio.play()
		if (active()) toast('当前音质：' + (actualQuality || qualities[db.quality]))
	} catch (error) {
		if (active()) toast(error)
	} finally {
		$('quality').disabled = false
	}
}
function playbackSource(t) {
	if (db.downloads.some((item) => key(item) === key(t))) return t
	const replacement = db.repairs[favoriteKey(t)]
	return replacement ? { ...t, bvid: replacement, cid: undefined, part: 1 } : t
}
async function openTrack(t, active) {
	const source = playbackSource(t)
	try {
		return await call('open', source, db.quality)
	} catch (error) {
		if (!active() || !unavailable(String(error))) throw error
	}
	const song = {
		title: t.title,
		artists: t.externalSong?.artists || [t.artist || ''],
		duration: t.duration * 1000,
	}
	const choices = (await call('chartMatches', song)).filter(
		(c) => c.track.bvid !== source.bvid && c.track.bvid !== t.bvid,
	)
	if (!active()) return
	if (!choices.length) throw Error('原视频已失效，未找到替代版本')
	const good = choices.filter((c) =>
		trusted(c.score, c.track.duration, t.duration),
	)
	let choice = good.length === 1 ? good[0] : null
	if (!choice) {
		const answer = await ask(
			'原视频失效，请选择替代音源',
			select(
				esc(t.title),
				'index',
				choices.map(
					(c) =>
						time(c.track.duration) +
						' · ' +
						c.track.videoTitle +
						' · ' +
						c.author,
				),
				0,
			),
		)
		if (!answer || !active()) throw Error('已取消换源')
		choice = choices[answer.index]
	}
	const response = await call('open', choice.track, db.quality)
	if (active()) {
		db.repairs[favoriteKey(t)] = choice.track.bvid
		save()
		toast('已切换到可用版本，原曲信息已保留')
	}
	return response
}
async function play(
	i,
	resume = false,
	auto = true,
	queue = db.queue,
	direction = 1,
	explicit = false,
) {
	if (!queue.length) return toast('请先选择曲目')
	selectionId++
	const id = ++requestId
	const selection = selectionId
	const original = db.queue
	let index = (i + queue.length) % queue.length
	for (let count = 0; !queue[index]?.bvid; count++) {
		if (count >= queue.length) return toast('队列中没有匹配的歌曲')
		const item = queue[index]
		if (!item) return
		const direct = explicit && item.song?.key.startsWith('external::')
		const t = await resolvedTrack(
			item,
			false,
			!direct,
			() => id === requestId && selection === selectionId,
		).catch((error) => {
			if (direct && id === requestId && selection === selectionId) toast(error)
			return null
		})
		if (direct && !t) return
		if (
			id !== requestId ||
			selection !== selectionId ||
			original !== db.queue ||
			queue[index] !== item
		)
			return
		if (direct && t) {
			const existing = queue.findIndex((other) => key(other) === key(t))
			if (existing >= 0) {
				queue[existing] = t
				queue.splice(index, 1)
				index = existing > index ? existing - 1 : existing
			} else queue[index] = t
			break
		}
		if (t && !queue.some((other) => key(other) === key(t))) {
			queue[index] = t
			break
		}
		const next = index + direction
		if (db.mode === 0 && (next < 0 || next >= queue.length))
			return toast('没有更多可播放的歌曲')
		index = (next + queue.length) % queue.length
	}
	setup()
	if (
		queue !== db.queue &&
		!queue.some((item) => current && favoriteKey(item) === favoriteKey(current))
	)
		shuffleHistory.length = 0
	db.queue = queue
	if (auto) void context.resume()
	audio.onloadedmetadata = null
	audio.pause()
	audio.removeAttribute('src')
	audio.load()
	record = null
	gain = 1
	db.index = index
	const t = db.queue[db.index]
	current = t
	actualQuality = ''
	applySound()
	playWhenReady = auto
	paintPlayback(auto)
	videoSession = {}
	save()
	lines = []
	lastLine = -1
	resetProgress()
	showTrack(t)
	if ($('upNext').open) openQueue()
	void panel(pane)
	let res
	try {
		res = await openTrack(
			t,
			() => requestId === id && current === t && selection === selectionId,
		)
		if (!res) return
	} catch (error) {
		if (requestId === id) {
			playWhenReady = false
			paintPlayback(false)
			toast(error)
		}
		return
	}
	if (requestId !== id) return
	setAudioSource(t, res, resume ? db.position[key(t)] : 0)
	navigator.mediaSession.metadata = new MediaMetadata({
		title: t.title,
		artist: t.artist,
		album: t.album || '',
	})
	if (playWhenReady) {
		playWhenReady = false
		try {
			await audio.play()
		} catch (error) {
			if (requestId === id) {
				paintPlayback(false)
				throw error
			}
		}
	}
}
const shuffleHistory = []
function rememberPlayed() {
	if (
		db.mode !== 3 ||
		!current ||
		shuffleHistory.at(-1) === favoriteKey(current)
	)
		return
	shuffleHistory.push(favoriteKey(current))
}
function step(dir, ended = false) {
	if (dir < 0 && db.mode === 3) {
		const indices = new Map(db.queue.map((t, i) => [favoriteKey(t), i]))
		while (shuffleHistory.length) {
			const id = shuffleHistory.at(-1)
			if (indices.has(id) && (!current || id !== favoriteKey(current)))
				return play(indices.get(id), false, true, db.queue, -1)
			shuffleHistory.pop()
		}
		return
	}
	if (ended && db.mode === 0 && db.index === db.queue.length - 1) return
	const i =
		db.mode === 3 && db.queue.length > 1
			? db.index + 1 + Math.floor(Math.random() * (db.queue.length - 1))
			: db.index + (ended && db.mode === 2 ? 0 : dir)
	return play(i, false, true, db.queue, dir)
}
function pausePlayback() {
	playWhenReady = false
	paintPlayback(false)
	selectionId++
	audio.pause()
}
async function toggle() {
	if (playWhenReady && !audio.src) {
		pausePlayback()
		return
	}
	if (!current || audio.error || !audio.src)
		return play(db.index, true, true, db.queue, 1, true)
	if (audio.paused) {
		await context.resume()
		await audio.play()
	} else pausePlayback()
}
function paintPlayback(playing) {
	if (miniOpen) void call('miniState', { ...miniInfo(), playing })
	document.body.classList.toggle('playing', playing)
	$('play').title = playing ? '暂停' : '播放'
	$('play').setAttribute('aria-label', $('play').title)
}
audio.onplay = () => paintPlayback(true)
audio.onplaying = rememberPlayed
audio.onpause = () => {
	paintPlayback(playWhenReady || !audio.paused)
	save()
}
audio.onended = () => {
	if (!current || !audio.src) return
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
	$('seek').max =
		Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 1
	$('seek').value = sec
	$('seek').style.setProperty(
		'--fill',
		(audio.duration ? (100 * sec) / audio.duration : 0) + '%',
	)
	$('end').textContent = time(
		Number.isFinite(audio.duration) ? audio.duration : 0,
	)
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
	const ms = audio.currentTime * 1000 - (db.offset[key(current)] || 0)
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
					(l.startTime + (db.offset[key(current)] || 0)) / 1000,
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
// 保留工具栏占位，避免显隐时正在滚动的歌词跳动。
function lyricControls(box) {
	const controls = document.createElement('div')
	controls.className = 'lyric-controls'
	let timer
	const reveal = () => {
		controls.classList.add('visible')
		clearTimeout(timer)
		timer = setTimeout(() => controls.classList.remove('visible'), 3000)
	}
	for (const event of [
		'pointerenter',
		'pointermove',
		'pointerdown',
		'click',
		'keydown',
		'wheel',
	])
		controls.addEventListener(event, reveal)
	box.append(controls)
	return controls
}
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
	const showOffset = () => {
		const value = document.createElement('span')
		value.setAttribute('aria-live', 'polite')
		const refresh = () => {
			const ms = db.offset[k] || 0
			value.textContent = '歌词 ' + (ms > 0 ? '+' : '') + ms / 1000 + ' 秒'
		}
		const adjust = (delta) => {
			if (!active()) return
			db.offset[k] = (db.offset[k] || 0) + delta
			refresh()
			syncLine()
			save()
		}
		refresh()
		tools(
			box,
			button('−0.5 秒', () => adjust(-500)),
			value,
			button('+0.5 秒', () => adjust(500)),
		).classList.add('lyric-offset')
	}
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
				db.lyrics[k] = { ...result.data, cachedAt: Date.now() }
				save()
			}
		}
		if (result) {
			renderLines(list, result.rows)
			status.textContent =
				(sources[result.data.source] || '自定义歌词') +
				' · ' +
				(result.data.matchedTitle || t.title)
			status.title = status.textContent
			showOffset()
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
				rows = subtitleLines(await call('subtitle', track.subtitle_url), true)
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
			showOffset()
			menu.append(
				button('查找', async () => {
					const r = await ask('定位字幕', input('关键词', 'term'))
					const term = r?.term.trim()
					if (!term || !active()) return
					const line = rows.find((l) => l.content.includes(term))
					if (line)
						audio.currentTime = Math.max(
							0,
							(line.startTime + (db.offset[k] || 0)) / 1000,
						)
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
			await lyricPane(t, lyricControls(box), list, busy, id)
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
					const b = button('加载更多', async () => {
						b.disabled = true
						try {
							await more(result.next)
							b.remove()
						} catch (error) {
							if (id !== paneId) return
							b.textContent = '重试加载'
							b.disabled = false
							toast(error)
						}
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
	if (current !== t) return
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
	const data = JSON.parse(text.replace(/^\uFEFF/, ''))
	if (validList(data) && data.version === undefined) {
		data.items = data.items.map((t) => ({ ...t, addedAt: Date.now() }))
		db.lists.push(data)
		save()
		return listPage(data)
	}
	if (!validLibrary(data))
		throw Error('桌面端备份不完整或格式错误，未更改本地音乐库')
	if (!(await ask('恢复本地音乐库？', '将替换本机的歌单、设置和播放记录。')))
		return
	data.index = queueIndex(data)
	restoring = true
	clearTimeout(saveTimer)
	requestId++
	audio.pause()
	try {
		await call('save', data, true, db)
		location.reload()
	} catch (error) {
		restoring = false
		save()
		throw error
	}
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
		if (!validList(remoteList)) throw Error('云端歌单格式错误，未更改本地歌单')
		const local = db.lists.find((l) => l.shareId === id)
		const dates = new Map(
			local?.items.map((t) => [favoriteKey(t), t.addedAt || 0]),
		)
		remoteList.items = remoteList.items.map((t) => ({
			...t,
			addedAt: dates.get(favoriteKey(t)) ?? Date.now(),
		}))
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
	if (
		choice.op === 'pull' &&
		!(await ask('用云端版本替换本地歌单？', '本地尚未推送的修改将会丢失。'))
	)
		return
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
	const update = await cloud(
		choice.op,
		choice.op === 'push' ? list : list.shareId,
	)
	if (choice.op === 'pull' && !validList(update))
		throw Error('云端歌单格式错误，未更改本地歌单')
	Object.assign(list, update)
	save()
	listPage(list)
}
function renderDataLocation(info) {
	const label = $('dataPath')
	if (!label || !info) return
	label.textContent =
		(info.root === info.defaultDir ? '默认位置　' : '当前位置　') + info.root
	$('moveData').disabled = info.migrating
	$('resetData').disabled = info.migrating || info.root === info.defaultDir
	$('moveData').textContent = info.migrating ? '正在迁移并校验…' : '更改位置'
}
async function moveData(reset) {
	$('moveData').disabled = $('resetData').disabled = true
	try {
		await call('save', db)
		renderDataLocation(await call('changeDataLocation', reset))
	} catch (error) {
		toast(error)
		renderDataLocation(await call('dataLocation'))
	}
}
let sleepEnd = 0
let miniOpen = false
const miniInfo = () => ({
	title: current
		? [current.title, current.artist].filter(Boolean).join(' · ')
		: 'BBPlayer',
	playing: playWhenReady || !audio.paused,
})
async function manageCache() {
	const { files, images } = await call('cacheUsage', db.downloads)
	const mb = (n) => (n / 1048576).toFixed(2) + ' MB'
	const lyrics = new Blob([JSON.stringify(db.lyrics)]).size
	const result = await ask(
		'缓存管理中心',
		'<p>音频 ' +
			mb(files.reduce((n, f) => n + f.size, 0)) +
			' · 歌词 ' +
			mb(lyrics) +
			' · 封面等网页缓存 ' +
			mb(images) +
			'</p><p>在已缓存歌曲菜单中保护离线内容。清理会跳过受保护和正在播放的音频，保留手动歌词。</p>' +
			input(
				'音频上限 MB（0 不限制，超限先清旧文件）',
				'limit',
				db.cacheLimit,
				'number',
			) +
			input('清理多少天前的音频和自动歌词（0 不按时间）', 'age', 0, 'number') +
			select('封面等网页缓存', 'images', ['保留', '清空'], 0),
	)
	if (!result) return
	const limit = Number(result.limit),
		days = Number(result.age)
	if (![limit, days].every((n) => Number.isSafeInteger(n) && n >= 0))
		return toast('请输入非负整数')
	db.cacheLimit = limit
	save()
	if (result.images === '1') await call('clearImages')
	await trimCache(days)
	toast('缓存设置已应用')
}
async function trimCache(days = 0) {
	const items = [...db.downloads]
	const { files } = await call('cacheUsage', items)
	let total = files.reduce((n, f) => n + f.size, 0)
	const before = Date.now() - days * 86400000
	for (const { t, size, date } of files
		.map((f, i) => ({ ...f, t: items[i] }))
		.sort((x, y) => x.date - y.date)) {
		if (db.pinned.includes(key(t)) || (current && key(t) === key(current)))
			continue
		if (
			(days && date < before) ||
			(db.cacheLimit && total > db.cacheLimit * 1048576)
		) {
			await call('remove', t)
			db.downloads = db.downloads.filter((row) => key(row) !== key(t))
			total -= size
			save()
		}
	}
	if (days)
		for (const [id, data] of Object.entries(db.lyrics))
			if (data.cachedAt && data.cachedAt < before) delete db.lyrics[id]
	save()
	refreshButtons()
}
async function showNotes() {
	if (dialog.open || $('upNext').open) return
	$('dismiss').hidden = true
	try {
		await ask(
			'更新记录 · v' + appVersion,
			[notes.common, ...notes.windows.split('\n\n')]
				.map((line) => '<p>' + esc(line) + '</p>')
				.join(''),
		)
		await call('ackNotes')
	} finally {
		$('dismiss').hidden = false
	}
}

const updateUI = {
	status: '',
	release: null,
	action: 'check',
	busy: false,
	percent: 0,
}
function renderUpdate() {
	const box = $('releaseUpdate')
	if (!box) return
	const { status, release, action, busy, percent } = updateUI
	box.replaceChildren()
	const labels = {
		check: '检查更新',
		download: '下载安装包',
		install: '退出并安装',
	}
	const submit = button(labels[action], () => runUpdate(action), 'primary')
	submit.disabled = busy
	const bar = tools(box, submit, button('本版更新记录', showNotes))
	if (!busy && action !== 'check')
		bar.append(button('重新检查', () => runUpdate('check')))
	const text = message(box, status)
	text.setAttribute('role', 'status')
	if (busy && action === 'download') {
		const progress = document.createElement('progress')
		progress.max = 100
		progress.value = percent
		text.append(' ', progress, ' ' + percent + '%')
	}
	if (release) {
		const log = message(
			box,
			'v' +
				release.version +
				' · ' +
				(release.size / 1048576).toFixed(1) +
				' MB\n\n' +
				release.notes,
		)
		log.style.cssText =
			'white-space:pre-wrap;overflow-wrap:anywhere;max-height:36vh;overflow:auto'
	}
}
async function runUpdate(action) {
	if (updateUI.busy) return
	if (action === 'check') updateUI.release = null
	Object.assign(updateUI, {
		action,
		busy: true,
		percent: 0,
		status: {
			check: '正在检查 GitHub 正式版…',
			download: '正在下载并校验…',
			install: '正在启动安装程序…',
		}[action],
	})
	renderUpdate()
	try {
		const result = await call('update', action)
		if (action === 'check') {
			updateUI.release = result
			updateUI.status = result
				? '发现新版本，可查看下方更新日志。'
				: '已是最新版本。'
			if (result) updateUI.action = 'download'
		} else if (action === 'download') {
			updateUI.action = 'install'
			updateUI.status =
				'校验通过。安装时将退出播放器并保留个人数据。便携版将转为安装版，原文件保留。'
		}
	} catch (error) {
		updateUI.status = String(error.message || error)
			.split('Error: ')
			.pop()
		if (action === 'install') updateUI.action = 'download'
	} finally {
		updateUI.busy = false
		renderUpdate()
	}
}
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
			select('首选音质（下次播放生效）', 'quality', qualities, db.quality) +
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
		tools(
			form.lastChild,
			button('管理 B 站主题', () => settings(1)),
			button('收藏项目', () => call('project')),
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
		tools(
			group('桌面控制与维护'),
			button('迷你播放器', async () => {
				await call('mini', miniInfo())
				miniOpen = true
			}),
			button('全局快捷键', async () => {
				const result = await ask(
					'全局快捷键',
					'<p>例如 Ctrl+Alt+P，留空关闭。系统媒体键跟随当前播放会话。</p>' +
						['上一首', '播放 / 暂停', '下一首']
							.map((name, i) => input(name, 'k' + i, db.shortcuts[i]))
							.join(''),
				)
				if (!result) return
				const keys = [result.k0, result.k1, result.k2].map((k) => k.trim())
				await call('shortcuts', keys)
				db.shortcuts = keys
				save()
				toast('已应用快捷键')
			}),
			button('缓存管理中心', manageCache),
			button('导出脱敏日志', async () => {
				if (await call('diagnostics', log)) toast('已导出诊断记录')
			}),
		)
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
					pausePlayback()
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
		themeSettings({
			form,
			group,
			db,
			save,
			call,
			button,
			ask,
			select,
			esc,
			toast,
		})
	} else if (tab === 2) {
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
				settings(2)
			}),
		)
	} else if (tab === 3) {
		const location = group('数据保存位置')
		const label = message(location, '正在读取数据目录…')
		label.id = 'dataPath'
		const change = button('更改位置', () => moveData(false))
		const reset = button('恢复默认位置', () => moveData(true))
		change.id = 'moveData'
		reset.id = 'resetData'
		change.disabled = reset.disabled = true
		tools(
			location,
			change,
			reset,
			button('打开本机数据目录', () => call('folder')),
		)
		message(
			location,
			'切换时迁移音乐库、歌词、下载音频、主题及备份。登录会话保留在默认位置，外接磁盘需保持连接。',
		)
		void call('dataLocation').then(renderDataLocation).catch(toast)
		const local = group('本地音乐与备份')
		tools(
			local,
			button('导出桌面备份', () =>
				call('write', 'BBPlayer-plus-desktop.json', JSON.stringify(db)),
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
			group('BBPlayer · Windows ' + appVersion),
			'基于 Roitium 的 BBPlayer 独立维护 · MIT License。关闭窗口后在托盘运行，右键托盘图标退出。',
		)
		const box = document.createElement('div')
		box.id = 'releaseUpdate'
		group('版本更新').append(box)
		renderUpdate()
		message(
			group('搜索与播放'),
			'QQ 音乐、网易云和酷狗仅提供歌曲信息。在线播放使用 B 站匹配结果。',
		)
	}
}
let accountRequest = 0
async function account() {
	const id = ++accountRequest
	const result = await call('account').catch(() => null)
	if (id !== accountRequest) return
	user = result
	$('account').querySelector('span').textContent = user?.name || '登录 B 站'
	if (current && $('thumb')) void setupLike(current, $('thumb'))
	const route = visits[cursor]
	if (route?.render === browse) void browse(...route.args)
}
onEvent((name, data) => {
	if (name === 'updateProgress') {
		updateUI.percent = data
		renderUpdate()
	}
	if (name === 'miniClosed') miniOpen = false
	if (name === 'location') return renderDataLocation(data)
	if (name === 'warning') toast(data)
	if (name === 'key') return [() => step(-1), toggle, () => step(1)][data]()
	if (name === 'account') return account()
	if (name === 'floatClosed') floating = false
})
async function init() {
	try {
		const saved = await call('load')
		if (saved) {
			for (const name of [...Object.keys(db), 'searchHistory'])
				if (Object.hasOwn(saved, name)) db[name] = saved[name]
			db.index = queueIndex(db)
		}
	} catch (error) {
		toast('音乐库读取失败，已保护原文件。请在设置中恢复备份。')
	}
	document.body.classList.toggle('dark', db.dark)
	buildNav()
	if (db.shortcuts.some(Boolean))
		void call('shortcuts', db.shortcuts).catch(toast)
	if (db.skinId) {
		try {
			applySkin(await call('loadSkin', db.skinId))
		} catch {
			db.skinId = null
			toast('本机缺少已选主题，已恢复默认主题')
		}
	}
	const focusSearch = setupHistory()
	$('account').onclick = async () => {
		if (!user) return call('login')
		if (await ask('退出登录？', esc(user.name))) await call('logout')
	}
	$('searchKind').onchange = () => {
		setSearchKind($('searchKind').value)
		$('keyword').focus()
	}
	$('search').onsubmit = (e) => {
		e.preventDefault()
		const previous = visits[cursor]
		void search(
			$('keyword').value,
			1,
			$('searchKind').value === 'playlist'
				? 'playlist'
				: previous?.render === search && previous.args[2] !== 'playlist'
					? previous.args[2]
					: 'all',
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
	$('saveQueue').onclick = () => {
		$('upNext').close()
		void create(
			db.queue.filter((t) => t.bvid || t.song?.key.startsWith('external::')),
		)
	}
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
	$('forward').onclick = () => {
		if (audio.src) audio.currentTime += 15
	}
	$('seek').oninput = (e) => {
		if (!audio.src) return resetProgress()
		audio.currentTime = Number(e.target.value)
		if (current) {
			db.position[key(current)] = audio.currentTime
			save()
		}
	}
	$('volume').oninput = (e) => {
		if (db.volume > 0) lastVolume = db.volume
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
	$('quality').onclick = chooseQuality
	$('mode').onclick = () => {
		db.mode = (db.mode + 1) % 4
		shuffleHistory.length = 0
		rememberPlayed()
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
				focusSearch()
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
		play: () => {
			if (audio.paused && !playWhenReady) return toggle()
		},
		pause: pausePlayback,
		nexttrack: () => step(1),
		previoustrack: () => step(-1),
		seekto: (d) => (audio.currentTime = d.seekTime),
	}))
		navigator.mediaSession.setActionHandler(action, fn)
	applySound()
	if (await call('needsNotes')) void showNotes()
	void showChart()
	void account()
	if (db.downloads.length) void reconcileDownloads().catch(toast)
	if (db.queue[db.index]?.song?.key.startsWith('external::'))
		showTrack(db.queue[db.index])
	else if (db.queue.length) await play(db.index, true, false)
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
