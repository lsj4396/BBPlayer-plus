import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const { JSDOM } = createRequire(import.meta.url)('jsdom')

const read = (file) =>
	readFileSync(new URL('./dist/' + file, import.meta.url), 'utf8')

const tick = () => new Promise((resolve) => setImmediate(resolve))

const song = (n) => ({
	title: '曲目' + n,
	bvid: 'BV' + String(n).padStart(10, '0'),
	artist: '作者',
	duration: 180,
})

const outside = (n) => ({
	key: 'qqmusic:' + n,
	source: 'qqmusic',
	title: '外部' + n,
	artists: ['示例'],
	duration: 100000,
	rank: n,
})

const rows = (n) => Array.from({ length: n }, (_, i) => song(i + 1))

async function start(t, data = {}, handlers = {}) {
	const dom = new JSDOM(read('index.html'), {
		url: 'https://example.invalid',
		runScripts: 'outside-only',
		pretendToBeVisual: true,
	})

	const w = dom.window,
		d = w.document

	t.after(() => w.close())

	const one = (s) => d.querySelector(s),
		all = (s) => Array.from(d.querySelectorAll(s))

	const click = async (target) => {
		const el = target instanceof w.HTMLElement ? target : one(target)
		assert.ok(el, String(target))
		el.click()
		await tick()
	}

	const nav = (id) => click('[data-section="' + id + '"]')

	const search = async (q) => {
		one('#keyword').value = q
		one('#search').dispatchEvent(new w.Event('submit'))
		await tick()
	}

	const submit = async (values) => {
		for (const [name, value] of Object.entries(values))
			one('#fields [name="' + name + '"]').value = value
		one('#modal').dispatchEvent(new w.Event('submit', { cancelable: true }))
		await tick()
	}

	const audio = d.createElement('audio')
	let paused = true
	Object.defineProperty(audio, 'paused', { get: () => paused })
	audio.pause = () => {
		if (!paused) {
			paused = true
			audio.onpause()
		}
	}

	audio.play = async () => {
		paused = false
		audio.onplay()
		audio.onplaying?.()
	}

	audio.load = () => {}

	w.Audio = function () {
		return audio
	}

	w.AudioContext = class {
		resume = async () => {}
		createGain = () => ({
			gain: {},
			frequency: {},
			Q: {},
			connect: (node) => node,
		})
		createBiquadFilter = this.createGain
		createMediaElementSource = this.createGain
	}
	w.MediaMetadata = function (fields) {
		Object.assign(this, fields)
	}

	w.HTMLElement.prototype.scrollIntoView = () => {}

	w.HTMLDialogElement.prototype.showModal = function () {
		this.open = true
	}

	w.HTMLDialogElement.prototype.close = function (v) {
		this.open = false
		this.returnValue = v
		this.onclose?.()
	}

	w.matchMedia = () => ({ matches: false })
	w.navigator.mediaSession = { setActionHandler() {} }
	const calls = []

	const api = {
		load: () => data,
		account: () => null,
		charts: () => new Promise(() => {}),
		candidates: () => [],
		videoText: () => ({ subs: [] }),
		offline: (x) => x,
		open: (track) => ({ src: 'bbmedia://audio/' + track.bvid, track }),
		...handlers,
	}

	w.player = {
		windows: true,
		onEvent: () => {},
		flush: (db) => calls.push(['flush', structuredClone(db)]),
		call: async (name, ...args) => {
			calls.push([name, ...args])

			return api[name]?.(...args)
		},
	}
	w.eval(read('app.js'))
	await tick()

	return { one, all, click, nav, submit, audio, calls, w, search }
}

test('按最近一次播放排序，排行次数不改变收藏的歌手名', async (t) => {
	const history = [1, 2, 1].map((i, n) => ({ t: song(i), date: n, seconds: 1 }))
	const lists = [{ name: '我喜欢', items: [] }]
	const { nav, click, all, one } = await start(t, { history, lists })

	assert.equal(
		one('[data-section=recent]').nextElementSibling.dataset.section,
		'liked',
	)
	await nav('recent')
	assert.equal(one('#nav [aria-current]').dataset.section, 'recent')
	assert.deepEqual(
		all('.row b').map((b) => b.textContent),
		['曲目1', '曲目2'],
	)
	await nav('local')
	await click('#sections button:last-child')
	assert.deepEqual(
		all('.row b').map((b) => b.textContent),
		['曲目1', '曲目2'],
	)
	await click('#commands button:last-child')
	await click('.row [data-action=heart]')
	assert.equal(lists[0].items[0].artist, '作者')
})

for (const playing of [true, false])
	test('队列移除当前及最后一首，保留播放状态 ' + playing, async (t) => {
		const { click, one, audio } = await start(t, {
			queue: rows(3),
			index: 1,
		})

		if (playing) await click('#play')
		await click('#queue')
		const remove = () => click('.queue-remove')

		await remove()
		assert.equal(one('#mini b').textContent, '曲目2')
		await remove()
		assert.equal(one('#mini b').textContent, '曲目3')
		assert.equal(audio.paused, !playing)
		await remove()
		assert.ok(one('#mini').disabled)
		assert.ok(audio.paused)
		assert.equal(audio.getAttribute('src'), null)
	})

test('快速退出仍提交最后一次收藏', async (t) => {
	const { nav, click, w, calls } = await start(t, {
		lists: [{ name: '我喜欢', items: rows(1) }],
	})

	await nav('liked')
	await click('.row [data-action=heart]')
	w.dispatchEvent(new w.Event('beforeunload'))
	assert.equal(
		calls.findLast((c) => c[0] === 'flush')?.[1].lists[0].items.length,
		0,
	)
})

test('输入 AV 完整链接按视频解析且后退取消搜索', async (t) => {
	const { one, click, search, calls } = await start(
		t,
		{},
		{ search: () => rows(1), musicSearch: () => new Promise(() => {}) },
	)

	await search('https://www.bilibili.com/video/av123?p=2')
	assert.equal(one('.row b')?.textContent, '曲目1')
	await search('测试')
	const before = calls.length
	await click('#previousPage')
	assert.ok(calls.slice(before).some((c) => c[0] === 'cancelSearch'))
})

test('外部歌曲匹配晚到时不抢播，切换页面后不弹出音源选择', async (t) => {
	const first = Promise.withResolvers()

	const { search, click, all, one, nav } = await start(
		t,
		{},
		{
			musicSearch: () => ({
				songs: [outside(1), outside(2)],
				users: [],
				failed: [],
				more: false,
			}),
			chartMatches: (s) =>
				s.rank === 1 ? first.promise : [{ score: 1, track: song(2) }],
		},
	)

	await search('歌名')
	const buttons = all('.platform-song button.grow')
	await click(buttons[0])
	await click(buttons[1])
	assert.equal(one('#mini b').textContent, '曲目2')
	first.resolve([{ score: 1, track: song(1) }])
	await tick()
	assert.equal(one('#mini b').textContent, '曲目2')
	await nav('liked')
	assert.equal(one('dialog').open, false)
})

test('重访搜索页后更换版本，收藏和下一首都使用新版本', async (t) => {
	const lists = [{ name: '我喜欢', items: [] }]

	const { search, click, all, submit, nav, one } = await start(
		t,
		{ lists },
		{
			musicSearch: () => ({
				songs: [outside(1)],
				users: [],
				failed: [],
				more: false,
			}),
			chartMatches: () =>
				rows(2).map((track) => ({ score: 1, track, author: '测试' })),
		},
	)

	await search('歌名')
	await click('.row .grow')
	await nav('mine')
	await search('歌名')
	await click(all('.row button').find((el) => el.textContent === '选版本'))
	await submit({ index: 1 })
	assert.equal(one('#mini b').textContent, '曲目2')
	await click('.row [data-action=heart]')
	assert.equal(lists[0].items[0].bvid, song(2).bvid)
	await click('.row [data-icon=next]')
	assert.equal(one('#toast').textContent, '正在播放这首歌')
})

test('旧的在线请求失败或返回后不会改写新曲目的媒体地址', async (t) => {
	const first = Promise.withResolvers()

	const { nav, all, click, audio, one } = await start(
		t,
		{ lists: [{ name: '我喜欢', items: rows(2) }] },
		{
			open: (track) =>
				track.title === '曲目1'
					? first.promise
					: { src: 'bbmedia://audio/two', track },
		},
	)

	await nav('liked')
	const buttons = all('.row .grow')
	await click(buttons[0])
	await click(buttons[1])
	first.resolve({ src: 'bbmedia://audio/one', track: song(1) })
	await tick()
	assert.equal(audio.src, 'bbmedia://audio/two')
	assert.equal(one('#mini b').textContent, '曲目2')
})

test('启动时清理丢失的缓存记录，删除缓存后可再次缓存', async (t) => {
	const tracks = rows(2)
	let disk = tracks.slice(0, 1)

	const { click, submit, nav, all, one } = await start(
		t,
		{ downloads: tracks, lists: [{ name: '我喜欢', items: tracks }] },
		{
			offline: () => disk,
			remove: () => {
				disk = []
			},
		},
	)

	await nav('liked')
	assert.deepEqual(
		all('.row [data-action=download]').map((b) => b.disabled),
		[true, false],
	)
	await nav('local')
	await click('.row > button:nth-last-child(2)')
	await submit({ action: 'erase' })
	assert.ok(one('.empty'))
	await nav('liked')
	assert.ok(!one('.row [data-action=download]').disabled)
})

test('删除歌单的最后一曲后数量、底栏收藏按钮与空状态一致', async (t) => {
	const { nav, click, one } = await start(t, {
		lists: [{ name: '我喜欢', items: rows(1) }],
		queue: rows(1),
	})

	await nav('liked')
	await click('.row [data-action=heart]')
	assert.equal(one('#likedCount').textContent, '0')
	assert.equal(
		one('#now [data-action=heart]').getAttribute('aria-pressed'),
		'false',
	)
	assert.ok(one('.empty'))
})

test('从队列中切换曲目不应把新队列覆盖成未匹配的空结果', async (t) => {
	const item = { song: outside(1), title: '未匹配' }

	const { click, audio, one } = await start(
		t,
		{ queue: [song(1), item], index: 0 },
		{ chartMatches: () => [] },
	)

	await click('#play')
	await click('#next')
	assert.equal(one('#mini b').textContent, '曲目1')
	assert.equal(audio.paused, false)
})

test('队列中未匹配的歌曲可直接移除，不发起网络匹配', async (t) => {
	const item = { song: outside(1), title: '未匹配' }

	const { click, all, calls } = await start(t, {
		queue: [song(1), item],
	})

	await click('#queue')
	await click(all('.queue-remove')[1])
	assert.equal(all('.queue-song').length, 1)
	assert.ok(!calls.some((c) => c[0] === 'chartMatches'))
})

test('编辑正在播放的歌曲后标题和歌手同步更新，不重新播放', async (t) => {
	const { click, submit, nav, one, calls } = await start(t, {
		lists: [{ name: '我喜欢', items: rows(1) }],
	})

	await nav('liked')
	await click('.row .grow')
	await click('.row > button:last-child')
	await submit({ action: 'edit' })
	await submit({ title: '新标题', artist: '新作者' })
	assert.equal(one('#mini b').textContent, '新标题')
	assert.equal(one('#author').textContent, '新作者')
	assert.equal(calls.filter((c) => c[0] === 'open').length, 1)
})

test('播放暂停时手动拖动的进度在退出时一并保存', async (t) => {
	const { one, w, calls, audio } = await start(t, { queue: rows(1) })
	Object.defineProperty(audio, 'duration', { value: 180 })
	audio.ontimeupdate()
	const seek = one('#seek')
	seek.value = '46'
	seek.dispatchEvent(new w.Event('input'))
	w.dispatchEvent(new w.Event('beforeunload'))
	const data = calls.findLast((c) => c[0] === 'flush')[1]
	assert.equal(data.position[song(1).bvid + ':1'], 46)
})

test('切换页面后迟到的源选择请求不弹窗', async (t) => {
	const channel = Promise.withResolvers()

	const { search, click, nav, one } = await start(
		t,
		{},
		{
			musicSearch: () => ({
				songs: [outside(1)],
				users: [],
				failed: [],
				more: false,
			}),
			chartMatches: () => channel.promise,
		},
	)

	await search('测试')
	await click('.row .grow')
	await nav('mine')
	channel.resolve([{ score: 0, track: song(2) }])
	await tick()
	assert.ok(!one('dialog').open)
	assert.equal(one('#nav [aria-current]').dataset.section, 'mine')
})

test('读取外部歌单期间离开页面，不打断当前操作且允许继续导入', async (t) => {
	const channel = Promise.withResolvers()

	const { click, nav, one, submit } = await start(
		t,
		{},
		{ playlist: () => channel.promise },
	)

	await nav('mine')
	await click('#import')
	await submit({ link: 'playlist' })
	await nav('liked')
	channel.resolve({ playlist: { title: '待导入' }, tracks: [outside(1)] })
	await tick()
	assert.equal(one('#nav [aria-current]').dataset.section, 'liked')
	await nav('mine')
	assert.equal(one('#import').textContent, '继续导入')
	await click('#import')
	assert.equal(one('h1').textContent, '待导入')
})

test('音源打开前暂停，迟到的媒体响应不能自动开播', async (t) => {
	const response = Promise.withResolvers()

	const { nav, click, one, audio } = await start(
		t,
		{ lists: [{ name: '我喜欢', items: rows(1) }] },
		{ open: () => response.promise },
	)

	await nav('liked')
	await click('.row .grow')
	assert.equal(one('#play').title, '暂停')
	await click('#play')
	response.resolve({ src: 'bbmedia://audio/test', track: song(1) })
	await tick()
	assert.equal(one('#play').title, '播放')
	assert.equal(audio.paused, true)
	await click('#play')
	assert.equal(audio.paused, false)
})

test('热门歌单只展示三平台，使用独立缓存并忽略迟到的响应', async (t) => {
	const qq = Promise.withResolvers()

	const { click, all, one, calls } = await start(
		t,
		{},
		{
			popular: (source) =>
				source === 'qq'
					? qq.promise
					: [{ id: '42', title: source, views: 101, author: '作者' }],
		},
	)

	await click('#sections button:last-child')
	assert.deepEqual(
		all('.playlist-tabs b').map((el) => el.textContent),
		['QQ 音乐', '酷狗音乐', '网易云音乐'],
	)
	assert.equal(one('.playlist-tabs [aria-pressed=true]').dataset.source, 'qq')
	await click('[data-source=kugou]')
	qq.resolve([{ id: '42', title: 'QQ' }])
	await tick()
	assert.equal(one('.cover-card b').textContent, 'kugou')
	await click('[data-source=netease]')
	assert.equal(one('.cover-card b').textContent, 'netease')
	await click('[data-source=kugou]')
	assert.equal(one('.cover-card b').textContent, 'kugou')
	assert.deepEqual(
		calls.filter((c) => c[0] === 'popular').map((c) => c[1]),
		['qq', 'kugou', 'netease'],
	)
	assert.ok(
		!calls.some((c) =>
			['search', 'collection', 'candidates', 'chartMatches'].includes(c[0]),
		),
	)
})

test('平台歌单详情使用歌曲自己的封面、歌手和队列，分页去重，返回保留所选来源', async (t) => {
	const { click, one, all, calls, w } = await start(
		t,
		{},
		{
			popular: (source) => [{ id: '42', title: source, author: '编辑' }],
			popularTracks: (_source, _id, n) => ({
				items: (n === 1 ? [1, 2] : [2, 3]).map((i) => ({
					...outside(i),
					artists: ['歌手' + i],
					coverUrl: 'https://a.gtimg.cn/' + i + '.jpg',
				})),
				total: 3,
				more: n === 1,
			}),
			chartMatches: (s) => [
				{
					score: 10,
					track: {
						...song(1),
						title: s.title,
						artist: s.artists[0],
						cover: s.coverUrl,
					},
				},
			],
		},
	)

	await click('#sections button:last-child')
	await click('[data-source=kugou]')
	await click('.cover-card')
	assert.equal(one('.playlist-intro h1').textContent, 'kugou')
	assert.equal(one('.row img').src, 'https://a.gtimg.cn/1.jpg')
	assert.match(all('.row .grow small')[1].textContent, /歌手2/)
	assert.ok(!calls.some((c) => c[0] === 'chartMatches'))
	assert.equal(one('.song-pages'), null)
	assert.equal(one('.playlist-intro .primary').textContent, '播放全部')
	assert.equal(all('.row').length, 3)
	assert.deepEqual(
		calls.filter((c) => c[0] === 'popularTracks'),
		[
			['popularTracks', 'kugou', '42', 1],
			['popularTracks', 'kugou', '42', 2],
		],
	)
	await click('.playlist-intro .primary')
	assert.equal(one('#mini b').textContent, '外部1')
	w.dispatchEvent(new w.Event('beforeunload'))
	assert.equal(calls.findLast((c) => c[0] === 'flush')[1].queue.length, 3)
	await click('#commands button')
	assert.equal(
		one('.playlist-tabs [aria-pressed=true]').dataset.source,
		'kugou',
	)
})

test('平台故障可重试，刷新失败保留同平台歌单，离开后不再展示迟到的歌曲', async (t) => {
	let attempts = 0
	const pending = Promise.withResolvers()

	const { click, nav, one } = await start(
		t,
		{},
		{
			popular: () => {
				if (++attempts !== 2) throw Error('请求失败')

				return [{ id: '5', title: '恢复' }]
			},
			popularTracks: () => pending.promise,
		},
	)

	await click('#sections button:last-child')
	await click('.empty button')
	await click('#commands button')
	assert.equal(one('.cover-card b').textContent, '恢复')
	await click('.cover-card')
	await nav('liked')
	pending.resolve({ items: [outside(1)] })
	await tick()
	assert.equal(one('.platform-song'), null)
})

test('订阅合集缺失或失效封面使用默认图标，仍可打开', async (t) => {
	const { nav, click, all, w, calls } = await start(
		t,
		{},
		{
			account: () => ({ mid: 1, name: '测试' }),
			browse: (kind) =>
				kind === 'subs'
					? [
							{ kind: 'season', id: 1, title: '无封面' },
							{
								kind: 'folder',
								id: 2,
								title: '失效',
								cover: 'https://i.hdslb.com/missing.jpg',
							},
							{
								kind: 'season',
								id: 3,
								title: '正常',
								cover: 'https://i.hdslb.com/3.jpg',
							},
						]
					: [],
		},
	)

	await nav('bili')
	const [empty, broken, ok] = all('.cover-card')
	assert.ok(empty.querySelector('.collection-icon'))
	broken.querySelector('img').dispatchEvent(new w.Event('error'))
	assert.ok(broken.querySelector('.collection-icon'))
	assert.equal(ok.querySelector('img').src, 'https://i.hdslb.com/3.jpg')
	await click(broken)
	assert.deepEqual(calls.findLast((c) => c[0] === 'browse').slice(0, 4), [
		'browse',
		'folder',
		2,
		1,
	])
})

test('历史关键词按输入过滤、高亮与转义，键盘选取和关闭不误触搜索', async (t) => {
	const { one, all, w, click, calls } = await start(
		t,
		{ searchHistory: ['甲', 'A<em>BC', 'ABC'] },
		{
			musicSearch: () => ({ songs: [], users: [], failed: [], more: false }),
		},
	)

	const field = one('#keyword')
	field.focus()
	assert.equal(all('.recent-query').length, 3)
	field.value = 'bc'
	field.dispatchEvent(new w.Event('input'))
	assert.equal(all('.recent-query').length, 2)
	assert.equal(one('.recent-query mark').textContent, 'BC')
	assert.equal(one('.recent-query em'), null)

	const key = (k) =>
		w.document.activeElement.dispatchEvent(
			new w.KeyboardEvent('keydown', {
				key: k,
				bubbles: true,
				cancelable: true,
			}),
		)

	key('ArrowDown')
	assert.equal(w.document.activeElement, one('.recent-query'))
	key('Escape')
	assert.ok(one('#keywords').hidden)
	assert.equal(field.value, 'bc')
	field.dispatchEvent(
		new w.KeyboardEvent('keydown', {
			code: 'KeyK',
			ctrlKey: true,
			bubbles: true,
			cancelable: true,
		}),
	)
	assert.equal(one('#keywords').hidden, false)
	assert.equal(all('.recent-query').length, 3)
	assert.equal(field.selectionEnd, 2)
	field.dispatchEvent(new w.Event('input'))
	key('ArrowDown')
	key('ArrowUp')
	assert.equal(w.document.activeElement, field)
	assert.equal(all('.recent-query').length, 2)
	key('ArrowUp')
	await click(w.document.activeElement)
	assert.deepEqual(
		calls.findLast((c) => c[0] === 'musicSearch'),
		['musicSearch', 'ABC', 'all', 1],
	)
	assert.ok(one('#keywords').hidden)
	field.focus()
	await click(field)
	field.blur()
	assert.ok(one('#keywords').hidden)
})

test('单条删除、清空取消与确认可持久化，空历史不显示面板', async (t) => {
	const { one, all, w, click, submit, calls } = await start(t, {
		searchHistory: ['旧记录', '保留'],
	})

	const field = one('#keyword')
	field.focus()
	await click('.recent-remove')
	assert.equal(all('.recent-query').length, 1)
	assert.equal(one('.recent-query').textContent, '保留')
	await click('#clearKeywords')
	await click('#dismiss')
	await click(field)
	assert.equal(all('.recent-query').length, 1)
	await click('#clearKeywords')
	await submit({})
	await click(field)
	assert.ok(one('#keywords').hidden)
	w.dispatchEvent(new w.Event('beforeunload'))
	assert.equal(
		calls.findLast((c) => c[0] === 'flush')[1].searchHistory.length,
		0,
	)
	assert.ok(!calls.some((c) => c[0] === 'musicSearch'))
})

test('排行榜按平台切换，保留巅峰榜分组且不再请求 B 站榜单', async (t) => {
	const { one, all, click, calls } = await start(
		t,
		{},
		{
			charts: (source) => [
				{
					id: '27',
					title: source + '新歌榜',
					author: source === 'qq' ? '巅峰榜' : '',
				},
			],
			chartTracks: () => ({ items: [outside(1)], total: 1 }),
		},
	)

	await tick()
	assert.equal(one('#sections button').textContent, '排行榜')
	assert.deepEqual(
		all('.chart-tabs button').map((b) => b.dataset.source),
		['qq', 'kugou', 'netease'],
	)
	assert.equal(one('.collection-heading').textContent, '巅峰榜')
	await click('[data-source="kugou"]')
	await click('.rank-grid button')
	assert.equal(one('.playlist-intro h1').textContent, 'kugou新歌榜')
	assert.equal(one('.platform-song b').textContent, '外部1')
	assert.deepEqual(
		calls.find((c) => c[0] === 'chartTracks'),
		['chartTracks', 'kugou', '27', 1],
	)
	await click('#commands button:last-child')
	assert.equal(one('.rank-grid b').textContent, 'kugou新歌榜')
	assert.ok(!calls.some((c) => c[0] === 'chart' || c[1] === 'bilibili'))
})

test('同页歌单搜索独立重试、翻页、返回原页，分页条位于滚动区外', async (t) => {
	let offline = true

	const { one, all, click, search, nav, calls } = await start(
		t,
		{},
		{
			playlistSearch: (s, q, n) => {
				if (s === 'kugou' && offline) throw Error('离线')

				return { items: [{ id: '42', title: s + q + n }], more: n === 1 }
			},
			popularTracks: () => ({ items: [outside(1)], total: 1 }),
		},
	)

	one('#searchKind').value = 'playlist'
	await search('民谣')
	assert.equal(all('.search-group').length, 3)
	assert.deepEqual(
		all('.cover-card b').map((b) => b.textContent),
		['qq民谣1', 'netease民谣1'],
	)
	offline = false
	await click('.search-group:not(:has(.covers)) button')
	assert.equal(all('.cover-card').length, 3)
	assert.ok(one('#view + #pager button').disabled)
	await click('#pager button:last-child')
	assert.equal(one('.cover-card b').textContent, 'qq民谣2')
	assert.ok(one('#pager button:last-child').disabled)
	await click('.cover-card')
	assert.equal(one('#pager').childElementCount, 0)
	await click('#commands button')
	assert.equal(one('.cover-card b').textContent, 'qq民谣2')
	await click('#pager button')
	assert.equal(one('.cover-card b').textContent, 'qq民谣1')
	await nav('liked')
	assert.equal(one('#pager').childElementCount, 0)
	assert.ok(!calls.some((c) => c[0] === 'musicSearch'))
})

test('平台歌单内搜索自动查找后续页，清空恢复原序，加入队列仅包含匹配项', async (t) => {
	const { one, all, w, click, calls } = await start(
		t,
		{},
		{
			popular: () => [{ id: '8', title: '测试' }],
			popularTracks: (_s, _id, n) => ({
				items: [{ ...outside(n), artists: ['乐队' + n] }],
				more: n < 3,
				total: 3,
			}),
		},
	)

	await click('#sections button:last-child')
	await click('.cover-card')
	const field = one('.song-filter')
	field.value = '乐队3'
	field.dispatchEvent(new w.Event('input'))
	await tick()
	assert.equal(all('.row').length, 1)
	assert.equal(one('.row b').textContent, '外部3')
	assert.equal(one('.place').textContent, '03')
	await click('.playlist-intro .tools button:nth-child(2)')
	w.dispatchEvent(new w.Event('beforeunload'))
	assert.deepEqual(
		calls.findLast((c) => c[0] === 'flush')[1].queue.map((v) => v.title),
		['外部3'],
	)
	field.value = ''
	field.dispatchEvent(new w.Event('input'))
	assert.deepEqual(
		all('.row b').map((b) => b.textContent),
		['外部1', '外部2', '外部3'],
	)
})

test('本地歌单按歌手过滤后删除选中项，保留隐藏曲目', async (t) => {
	const list = { name: '我喜欢', items: rows(3) }
	list.items[1].artist = 'The BAND'
	const { one, all, w, click, nav, submit } = await start(t, { lists: [list] })
	await nav('liked')
	const field = one('.song-filter')
	field.value = 'band'
	field.dispatchEvent(new w.Event('input'))
	assert.deepEqual(
		all('.row:not([hidden]) b').map((b) => b.textContent),
		['曲目2'],
	)
	await click('.row:not([hidden]) input')
	await click('.batch button:last-child')
	await submit({})
	assert.deepEqual(
		list.items.map((x) => x.title),
		['曲目1', '曲目3'],
	)
})

test('非播放页的队列弹窗保留原页面、滚动位置和搜索词，可切歌或关闭', async (t) => {
	const { one, all, click, nav, calls } = await start(t, {
		queue: rows(3),
		index: 1,
	})

	await nav('liked')
	const body = one('#view').firstChild
	one('#view').scrollTop = 80
	one('#keyword').value = '保留查询'
	const before = calls.length
	await click('#queue')
	assert.ok(one('#upNext').open)
	assert.equal(all('#queueList .queue-song').length, 3)
	assert.equal(one('#queueList .active b').textContent, '曲目2')
	await click('#closeQueue')
	assert.equal(one('#upNext').open, false)
	assert.equal(calls.length, before)
	await click('#queue')
	await click('#queueList .queue-entry:last-child .queue-song')
	assert.equal(one('#mini b').textContent, '曲目3')
	assert.equal(one('#view').firstChild, body)
	assert.equal(one('#view').scrollTop, 80)
	assert.equal(one('#keyword').value, '保留查询')
	assert.equal(one('#upNext').open, false)
	await click('#mini')
	await click('#queue')
	assert.ok(one('#upNext').open)
	assert.equal(one('#manageQueue'), null)
})

test('空队列有空态；空字符串和纯空白搜索均不触发校验或请求', async (t) => {
	const { one, click, search, calls } = await start(t)
	await click('#queue')
	assert.match(one('#queueList').textContent, /队列为空/)
	await click('#closeQueue')
	const body = one('#view').firstChild
	const before = calls.length

	for (const kind of ['playlist', 'all']) {
		one('#searchKind').value = kind

		for (const q of ['', '   ', '　']) {
			await search(q)
			assert.ok(one('#search').checkValidity())
			await click('#search button')
		}
	}

	assert.equal(calls.length, before)
	assert.equal(one('#view').firstChild, body)
	assert.ok(one('#toast').hidden)
})

test('热门歌单一键跨页导入我喜欢，跳过不确定版本、重复 BV 和已有曲目，不改变队列', async (t) => {
	const lists = [{ name: '我喜欢', items: [song(1)] }]

	const { click, submit, one, calls } = await start(
		t,
		{ lists },
		{
			popular: () => [{ id: 'one', title: '推荐歌单' }],
			popularTracks: (_s, _id, n) => ({
				items: (n === 1 ? [1, 2, 3] : [3, 4, 5, 6]).map(outside),
				more: n === 1,
				total: 6,
			}),
			chartMatches: (s) => {
				if (s.rank === 4) throw Error('网络异常')

				return [
					{
						score: s.rank === 3 ? 0 : 10,
						track: song(s.rank === 5 ? 2 : s.rank),
					},
				]
			},
		},
	)

	await click('#sections button:last-child')
	await click('.cover-card')
	await click('#catalogImport')
	await submit({ index: '0' })
	assert.deepEqual(
		lists[0].items.map((track) => track.title),
		['曲目2', '曲目6', '曲目1'],
	)
	assert.equal(one('#likedCount').textContent, '3')
	assert.match(one('#toast').textContent, /已导入 2 首.*跳过 4 首/)
	assert.equal(calls.filter((c) => c[0] === 'popularTracks').length, 2)
	assert.ok(!calls.some((c) => c[0] === 'open'))
	await click('#catalogImport')
	await submit({ index: '0' })
	assert.equal(lists[0].items.length, 3)
})

test('榜单按筛选结果新建歌单、追加至已有歌单，保留原始顺序', async (t) => {
	const lists = [
		{ name: '我喜欢', items: [] },
		{ name: '通勤', items: [] },
	]

	const { w, one, click, submit } = await start(
		t,
		{ lists },
		{
			charts: () => [{ id: 'one', title: '推荐榜' }],
			chartTracks: () => ({
				items: [1, 2, 3].map((i) => ({
					...outside(i),
					album: i === 2 ? '原版' : 'Live',
				})),
				total: 3,
			}),
			chartMatches: (s) => [{ score: 10, track: song(s.rank) }],
		},
	)

	await tick()
	await click('.rank-grid button')
	const field = one('.song-filter')
	field.value = 'LIVE'
	field.dispatchEvent(new w.Event('input'))
	await click('#catalogImport')
	await submit({ index: 'new' })
	assert.equal(one('#fields input').value, '推荐榜')
	await submit({ name: '现场' })
	assert.equal(lists[2].name, '现场')
	assert.equal(
		lists[2].items.map((track) => track.title).join(','),
		'曲目1,曲目3',
	)
	await click('#catalogImport')
	await submit({ index: '1' })
	assert.equal(
		lists[1].items.map((track) => track.title).join(','),
		'曲目1,曲目3',
	)
	assert.equal(lists[0].items.length, 0)
})

test('批量导入时榜期改变，整批停止且不创建空歌单', async (t) => {
	const lists = [{ name: '我喜欢', items: [] }]

	const { click, submit, one, calls } = await start(
		t,
		{ lists },
		{
			charts: () => [{ id: 'one', title: '榜单' }],
			chartTracks: (_source, _id, page) => ({
				date: page === 1 ? '第一期' : '第二期',
				items: [outside(page)],
				more: page === 1,
				total: 2,
			}),
		},
	)

	await tick()
	await click('.rank-grid button')
	await click('#catalogImport')
	await submit({ index: 'new' })
	await submit({ name: '混合榜期' })
	assert.match(one('#toast').textContent, /导入失败/)
	assert.equal(one('#catalogImport').textContent, '批量导入')
	assert.equal(lists.length, 1)
	assert.ok(!calls.some((c) => c[0] === 'chartMatches'))
})

test('批量导入可停止，离开页面后迟到的结果也不会写入', async (t) => {
	let done
	const lists = [{ name: '我喜欢', items: [] }]

	const { click, submit, nav, one } = await start(
		t,
		{ lists },
		{
			charts: () => [{ id: 'one', title: '榜单' }],
			chartTracks: () => ({ items: [outside(1), outside(2)], total: 2 }),
			chartMatches: (s) =>
				s.rank === 1
					? [{ score: 10, track: song(1) }]
					: new Promise((resolve) => {
							done = resolve
						}),
		},
	)

	await tick()
	await click('.rank-grid button')

	for (const action of [() => click('#catalogImport'), () => nav('liked')]) {
		await click('#catalogImport')
		await submit({ index: '0' })
		assert.match(one('#catalogImport').textContent, /停止/)
		await action()
		done([{ score: 10, track: song(2) }])
		await tick()
		assert.equal(lists[0].items.length, 0)
	}
})

const skinImage = 'data:image/png;base64,QUJD'

const skinFixture = {
	id: 42,
	name: '星夜',
	header: skinImage,
	library: skinImage,
	accent: '#72bbee',
}

test('B 站主题可搜索、选择变体并同步导航、页面和播放页，切回默认不改变队列', async (t) => {
	const { w, one, click, nav, calls, submit } = await start(
		t,
		{ queue: rows(2) },
		{
			installedSkins: () => [skinFixture],
			searchSkins: () => ({ items: [{ name: '夜色', kind: 'suit' }] }),
			skinVariants: () => [{ id: 10, name: '日间' }, skinFixture],
			installSkin: (item) => item,
		},
	)

	await nav('settings')
	await click('#sections button:nth-child(2)')
	one('.preferences input').value = '星'
	one('.preferences').dispatchEvent(new w.Event('submit', { cancelable: true }))
	await tick()
	await click('.preferences section:last-child .skin-card button')
	await submit({ index: '1' })
	const body = w.document.body
	assert.equal(body.style.getPropertyValue('--skin-color'), '#72bbee')

	for (const slot of ['header', 'side', 'footer', 'player'])
		assert.ok(body.style.getPropertyValue('--skin-' + slot).includes(skinImage))
	await nav('liked')
	assert.ok(one('#nav [data-section=library] .skin-icon'))
	await click('#mini')
	assert.ok(body.matches('.expanded.themed'))
	await click('#collapse')
	await nav('settings')
	await click('#sections button:nth-child(2)')
	await click('.skin-grid button')
	assert.ok(!body.classList.contains('themed'))
	assert.equal(one('.skin-icon'), null)
	w.dispatchEvent(new w.Event('beforeunload'))
	const saved = calls.findLast((c) => c[0] === 'flush')[1]
	assert.equal(saved.skinId, null)
	assert.equal(saved.queue.length, 2)
})

test('离线恢复已选主题，删除当前主题时自动还原默认样式', async (t) => {
	let list = [skinFixture]

	const { w, nav, click, submit, one, calls } = await start(
		t,
		{ skinId: 42 },
		{
			loadSkin: () => skinFixture,
			installedSkins: () => list,
			removeSkin: () => {
				list = []
			},
		},
	)

	assert.ok(one('.skin-icon'))
	await nav('settings')
	await click('#sections button:nth-child(2)')
	await click('.skin-card:last-child button:last-child')
	await submit({})
	assert.equal(one('.skin-icon'), null)
	assert.ok(!w.document.body.classList.contains('themed'))
	assert.ok(!calls.some((c) => c[0] === 'searchSkins'))
})

test('装扮无可用皮肤时提示用户，保留当前主题', async (t) => {
	const { w, nav, click, one } = await start(
		t,
		{ skinId: 42 },
		{
			loadSkin: () => skinFixture,
			installedSkins: () => [skinFixture],
			searchSkins: () => ({ items: [{ name: '收藏', kind: 'collection' }] }),
			skinVariants: () => [],
		},
	)

	await nav('settings')
	await click('#sections button:nth-child(2)')
	one('.preferences input').value = '收藏'
	one('.preferences').dispatchEvent(new w.Event('submit', { cancelable: true }))
	await tick()
	await click('.preferences section:last-child .skin-card button')
	assert.match(one('.preferences [role=status]').textContent, /没有可应用/)
	assert.ok(w.document.body.classList.contains('themed'))
})

test('歌词工具栏移入显示，操作后重新计时，静止三秒隐藏', async (t) => {
	const { click, one, w } = await start(t, { queue: rows(1), index: 0 })
	await click('#play')
	await click('[data-pane="歌词"]')
	const bar = one('.lyric-controls')
	assert.ok(bar.querySelector('.lyric-actions'))
	assert.equal(bar.classList.contains('visible'), false)

	const timers = new Map()
	const schedule = w.setTimeout
	const cancel = w.clearTimeout
	w.setTimeout = (callback, ms) => {
		if (ms !== 3000) return schedule(callback, ms)
		const id = -timers.size - 1
		timers.set(id, callback)

		return id
	}

	w.clearTimeout = (id) => {
		if (!timers.delete(id)) cancel(id)
	}

	bar.dispatchEvent(new w.Event('pointerenter'))
	assert.ok(bar.classList.contains('visible'))
	const first = [...timers.values()][0]
	bar.dispatchEvent(new w.Event('pointermove'))
	assert.equal(timers.size, 1)
	const hide = [...timers.values()][0]
	assert.notEqual(first, hide)
	hide()
	assert.equal(bar.classList.contains('visible'), false)
	bar.dispatchEvent(new w.Event('pointermove'))
	assert.ok(bar.classList.contains('visible'))
	await click('[data-pane="评论"]')
	assert.equal(one('.lyric-controls'), null)
})

test('字幕歌词清理首尾音符，按半秒校时并同步跳转', async (t) => {
	const { one, click, audio } = await start(
		t,
		{ queue: rows(1), index: 0 },
		{
			videoText: () => ({ subs: [{ lan: 'zh', subtitle_url: 'test' }] }),
			subtitle: () => ({
				body: [
					{ from: 0, to: 1, content: '🎶 ♪' },
					{ from: 2, to: 4, content: '♪ ♫ 甲♪乙 🎵' },
				],
			}),
		},
	)

	await click('#play')
	await click('[data-pane="歌词"]')
	assert.equal(one('#lyric0')?.textContent, '甲♪乙')
	await click('.lyric-offset button:last-child')
	await click('#lyric0')
	assert.equal(audio.currentTime, 2.5)
	await click('.lyric-offset button:first-child')
	await click('.lyric-offset button:first-child')
	await click('[data-pane="歌词"]')
	await click('#lyric0')
	assert.equal(audio.currentTime, 1.5)
})

test('悬浮歌词独立关闭，更新双行歌词不会覆盖关闭按钮', (t) => {
	const dom = new JSDOM(read('lyrics.html'), { runScripts: 'outside-only' })
	const w = dom.window
	const close = w.close.bind(w)
	t.after(close)
	let receive
	w.player = {
		onEvent(callback) {
			receive = callback
		},
	}
	const closed = t.mock.method(w, 'close', () => {})
	w.eval(read('lyrics.js'))
	receive('line', '原文\n翻译')
	assert.equal(w.document.querySelector('#lyrics').textContent, '原文\n翻译')
	w.document.querySelector('#close').click()
	assert.equal(closed.mock.callCount(), 1)
})

test('悬浮歌词锁定与遮罩可独立切换，切换后保留歌词', async (t) => {
	const dom = new JSDOM(read('lyrics.html'), { runScripts: 'outside-only' })
	const w = dom.window
	t.after(() => w.close())
	const calls = []
	w.player = {
		call: async (...args) => calls.push(args),
		onEvent: (receive) => receive('line', '当前歌词'),
	}
	w.eval(read('lyrics.js'))
	const panel = w.document.querySelector('main')
	const lock = w.document.getElementById('lock')
	const mask = w.document.getElementById('mask')

	const checkLock = (locked) => {
		// JSDOM 的计算样式不包含 Electron 专用属性，直接检查匹配的规则。
		const regions = Array.from(w.document.styleSheets[0].cssRules).filter(
			(rule) => rule.style.getPropertyValue('-webkit-app-region'),
		)

		const region = (node) =>
			regions
				.findLast((rule) => node.matches(rule.selectorText))
				?.style.getPropertyValue('-webkit-app-region')

		assert.equal(region(panel), locked ? 'no-drag' : 'drag')

		for (const button of panel.querySelectorAll('button')) {
			assert.equal(region(button), 'no-drag')
		}

		for (const [selector, visible] of [
			['.open-lock', !locked],
			['.closed-lock', locked],
		]) {
			const icon = lock.querySelector(selector)

			assert.equal(w.getComputedStyle(icon).display !== 'none', visible)
		}
	}

	checkLock(false)
	lock.click()
	await tick()
	mask.click()
	checkLock(true)
	assert.ok(panel.matches('.locked.unmasked'))
	assert.equal(lock.title, '解锁悬浮歌词')
	assert.equal(mask.title, '显示遮罩')
	lock.click()
	await tick()
	checkLock(false)
	assert.ok(panel.matches('.unmasked:not(.locked)'))
	mask.click()
	assert.equal(panel.className, '')
	assert.equal(w.document.getElementById('lyrics').textContent, '当前歌词')
	assert.deepEqual(calls, [
		['lockLyrics', true],
		['lockLyrics', false],
	])
})

test('播放页点击歌名按完整标题搜索音乐，保留播放状态和队列', async (t) => {
	const title = '  示例 & <现场> BV1234567890  '

	const { one, click, calls, audio, w } = await start(
		t,
		{ queue: [{ ...song(1), title }, song(2)], index: 0 },
		{ musicSearch: () => ({ songs: [], users: [], failed: [], more: false }) },
	)

	one('#searchKind').value = 'playlist'
	await click('#play')
	audio.currentTime = 23
	await click('#mini')
	assert.ok(w.document.body.classList.contains('expanded'))
	await click('#trackTitle')
	assert.equal(w.document.body.classList.contains('expanded'), false)
	assert.equal(one('#keyword').value, title.trim())
	assert.equal(one('#searchKind').value, 'music')
	assert.deepEqual(
		calls.find(([kind]) => kind === 'musicSearch'),
		['musicSearch', title.trim(), 'all', 1],
	)
	assert.equal(audio.paused, false)
	assert.equal(audio.currentTime, 23)
	assert.equal(one('#mini b').textContent, title)
	await click('#next')
	assert.equal(one('#mini b').textContent, '曲目2')
})

test('标题栏不显示图标，窗口按钮配色随播放页和主题切换', async (t) => {
	const { one, click, calls, nav, w } = await start(t, {
		queue: rows(1),
		dark: false,
	})

	const contrast = () => calls.findLast(([name]) => name === 'titleContrast')[1]

	assert.equal(one('#window-title').textContent.trim(), '')
	assert.equal(one('#window-title img'), null)
	assert.equal(one('aside h2').textContent.trim(), 'BBPlayer')
	assert.equal(one('header #window-title'), null)
	assert.equal(contrast(), false)
	await click('#mini')
	assert.equal(contrast(), true)
	await click('#collapse')
	assert.equal(contrast(), false)
	await nav('settings')
	const theme = one('[name="theme"]')
	theme.value = 'dark'
	theme.dispatchEvent(new w.Event('change', { bubbles: true }))
	assert.equal(contrast(), true)
})

const catalogFixture = () => [{ id: '42', title: '分页测试' }]

test('榜单重复分页清除内存和持久缓存，重试获取新结果', async (t) => {
	let attempts = 0

	const { click, all, w } = await start(
		t,
		{},
		{
			charts: catalogFixture,
			chartTracks: (_source, _id, page) => {
				if (page === 1) return { items: [outside(1)], total: 2, more: true }
				attempts++

				return {
					items: [outside(attempts === 1 ? 1 : 2)],
					total: 2,
					more: attempts === 1,
				}
			},
		},
	)

	await tick()
	await click('.rank-grid button')
	assert.equal(attempts, 1)
	assert.equal(w.localStorage.getItem('ranking:qq:42:2'), null)
	await click(all('.song-pages button').find((b) => b.textContent === '重试'))
	assert.equal(attempts, 2)
	assert.equal(all('.platform-song').length, 2)
})

const selectionTracks = (_s, _id, n) => ({
	items:
		n === 1
			? Array.from({ length: 100 }, (_, i) => outside(i + 1))
			: [outside(101)],
	total: 101,
	more: n === 1,
})

for (const chart of [false, true]) {
	test(
		(chart ? '排行榜' : '热门歌单') + '每页 100 首，直接跳页并缓存已读页',
		async (t) => {
			const requests = []

			const tracks = (_source, _id, page) => {
				requests.push(page)

				return {
					items: Array.from({ length: page === 11 ? 25 : 100 }, (_, i) =>
						outside((page - 1) * 100 + i + 1),
					),
					total: 1025,
					more: page < 11,
				}
			}

			const { click, one, all } = await start(
				t,
				{},
				{
					charts: catalogFixture,
					popular: catalogFixture,
					popularTracks: tracks,
					chartTracks: tracks,
				},
			)

			await tick()

			if (!chart) await click('#sections button:last-child')
			await click(chart ? '.rank-grid button' : '.cover-card')

			const control = (label) =>
				all('.song-pages button').find((b) => b.textContent === label)

			assert.equal(all('.platform-song').length, 100)
			assert.equal(
				one('#view > .song-pages:last-child').textContent,
				'上一页123…91011下一页',
			)
			assert.ok(control('上一页').disabled)
			assert.deepEqual(requests, [1])
			await click(control('11'))
			assert.equal(all('.platform-song').length, 25)
			assert.equal(one('.place').textContent, '1001')
			assert.ok(control('下一页').disabled)
			assert.deepEqual(requests, [1, 11])
			await click(control('上一页'))
			assert.equal(one('.place').textContent, '901')
			await click(control('下一页'))
			await click(control('1'))
			assert.deepEqual(requests, [1, 11, 10])
			assert.equal(one('.song-pages [aria-current]').textContent, '1')
		},
	)
}

for (const chart of [false, true]) {
	test(
		(chart ? '排行榜' : '热门歌单') + '跨页勾选、收藏、加入歌单和队列',
		async (t) => {
			const lists = [
				{ name: '我喜欢', items: [] },
				{ name: '通勤', items: [] },
			]

			const { click, one, all, submit, w, calls } = await start(
				t,
				{ lists },
				{
					charts: catalogFixture,
					popular: catalogFixture,
					chartTracks: selectionTracks,
					popularTracks: selectionTracks,
					chartMatches: (s) => [
						{ score: 10, track: song(Number(s.title.slice(2))) },
					],
				},
			)

			await tick()

			if (!chart) await click('#sections button:last-child')
			await click(chart ? '.rank-grid button' : '.cover-card')

			const press = (label) =>
				click(
					all('#view button').find((b) => b.textContent === label && !b.hidden),
				)

			await press('批量选择')
			assert.ok(one('.song-selection button:nth-of-type(2)').disabled)
			await click(all('.platform-song input')[2])
			await press('下一页')
			await press('全选本页')
			assert.equal(one('.song-selection strong').textContent, '已选 2 首')
			await press('上一页')
			assert.ok(all('.platform-song input')[2].checked)
			await press('加入播放队列')
			w.dispatchEvent(new w.Event('beforeunload'))
			assert.equal(
				calls
					.findLast((c) => c[0] === 'flush')[1]
					.queue.map((track) => track.title)
					.join(','),
				'外部3,外部101',
			)
			await press('收藏')
			await press('收藏')
			await press('加入歌单')
			await submit({ index: '1' })

			for (const l of lists)
				assert.equal(
					l.items.map((track) => track.title).join(','),
					'曲目3,曲目101',
				)
			await press('清空选择')
			assert.equal(one('.song-selection strong').textContent, '已选 0 首')
			await press('退出批量')
			assert.equal(one('.platform-song input'), null)
		},
	)
}

test('外链歌单可清空、全选、跨页面保留勾选，保存后只在播放时匹配指定歌曲', async (t) => {
	const lists = [{ name: '我喜欢', items: [] }]
	const tracks = [outside(1), outside(2), outside(3), outside(1)]

	const { click, all, one, nav, submit, calls } = await start(
		t,
		{ lists },
		{
			playlist: () => ({ playlist: { title: '外部歌单' }, tracks }),
			chartMatches: (s) => [
				{ score: 100, track: { ...song(s.rank), title: s.title } },
			],
		},
	)

	await nav('mine')
	await click('#import')
	await submit({ link: 'https://music.163.com/playlist?id=123' })
	const boxes = () => all('#view .row input')
	assert.equal(boxes().length, 4)
	assert.ok(boxes().every((box) => box.checked))
	await click('#externalToggle')
	assert.ok(one('#externalSave').disabled)
	await click('#externalToggle')
	assert.ok(boxes().every((box) => box.checked))
	await click(boxes()[1])
	await nav('liked')
	await nav('mine')
	await click('#import')
	assert.equal(boxes()[1].checked, false)
	await click('#externalSave')
	assert.deepEqual(
		Array.from(lists[1].items, (track) => track.title),
		['外部1', '外部3'],
	)
	assert.ok(lists[1].items.every((track) => !track.bvid))
	assert.ok(
		!calls.some(([name]) => ['match', 'chartMatches', 'open'].includes(name)),
	)
	await click(all('#view .row button.grow')[1])
	assert.deepEqual(
		calls.filter(([name]) => name === 'chartMatches').map((c) => c[1].title),
		['外部3'],
	)
	assert.equal(calls.find((c) => c[0] === 'open')[1].bvid, song(3).bvid)
})

test('恢复外链队列不主动匹配，点击无结果的歌曲不会自动搜索整张歌单', async (t) => {
	const queue = [1, 2].map((i) => ({
		title: '外部' + i,
		song: { ...outside(i), key: 'external::' + i },
	}))

	const { calls, click } = await start(
		t,
		{ queue, index: 0 },
		{ chartMatches: () => [] },
	)

	assert.ok(!calls.some((c) => c[0] === 'chartMatches'))
	await click('#play')
	assert.deepEqual(
		calls.filter((c) => c[0] === 'chartMatches').map((c) => c[1].title),
		['外部1'],
	)
	assert.ok(!calls.some((c) => c[0] === 'open'))
})

test('外链选曲可直接收藏，重复导入不新建歌单、不提前请求音源', async (t) => {
	const lists = [{ name: '我喜欢', items: [song(9)] }]

	const { nav, click, submit, all, calls, one } = await start(
		t,
		{ lists },
		{
			playlist: () => ({
				playlist: { title: '外部' },
				tracks: [outside(1), outside(2), outside(1)],
			}),
		},
	)

	for (let i = 0; i < 2; i++) {
		await nav('mine')
		await click('#import')
		await submit({ link: 'https://music.163.com/playlist?id=123' })
		await click('#externalToggle')
		assert.ok(one('#externalLiked').disabled)
		await click('#externalToggle')
		await click(all('#view .row input')[1])
		await click('#externalLiked')
	}

	assert.equal(lists.length, 1)
	assert.deepEqual(
		lists[0].items.map((track) => track.title),
		['外部1', '曲目9'],
	)
	assert.ok(!calls.some(([name]) => ['open', 'chartMatches'].includes(name)))
})

test('自建歌单批量收藏、入队、清空与退出，我喜欢可复制回自建歌单', async (t) => {
	const lists = [
		{ name: '我喜欢', items: [song(3)] },
		{ name: '自建', items: rows(2) },
	]

	const { click, one, all, nav, submit } = await start(t, { lists })

	const press = (label) =>
		click(
			all('#view .tools:not([hidden]) button').find(
				(b) => b.textContent === label && !b.hidden,
			),
		)

	await nav('mine')
	await click('.cover-card')
	await press('批量选择')
	await press('全选')
	await press('收藏')
	await press('收藏')
	assert.deepEqual(
		lists[0].items.map((track) => track.title),
		['曲目1', '曲目2', '曲目3'],
	)
	await press('加入播放队列')
	await click('#queue')
	assert.equal(all('#queueList .queue-song').length, 2)
	await click('#closeQueue')
	await press('清空选择')
	assert.equal(one('.song-selection strong').textContent, '已选 0 首')
	await press('退出批量')
	assert.ok(one('.song-selection').hidden)
	await nav('liked')
	await press('批量选择')
	await click(all('.row button.grow')[2])
	await press('加入歌单')
	await submit({ index: '1' })
	assert.deepEqual(
		lists[1].items.map((track) => track.title),
		['曲目1', '曲目2', '曲目3'],
	)
})

test('底栏切换在线音质保留进度和暂停状态，离线曲目只修改偏好', async (t) => {
	let offline = false

	const { click, audio, one, submit, calls } = await start(
		t,
		{ queue: rows(2), index: 0 },
		{
			open: (track, q) => ({
				track,
				quality: offline ? '离线' : Number(q),
				src: 'bbmedia://audio/' + q,
			}),
		},
	)

	Object.defineProperty(audio, 'duration', { value: 180 })
	await click('#play')
	audio.currentTime = 54
	await click('#quality')
	await submit({ quality: '30232' })
	assert.equal(audio.src, 'bbmedia://audio/30232')
	audio.currentTime = 0
	audio.onloadedmetadata()
	assert.equal(audio.currentTime, 54)
	assert.equal(audio.paused, false)
	await click('#play')
	await click('#quality')
	await submit({ quality: '30216' })
	assert.equal(audio.paused, true)
	assert.match(one('#quality').title, /流畅/)
	offline = true
	await click('#next')
	const before = calls.filter(([name]) => name === 'open').length
	await click('#quality')
	await submit({ quality: 'flac' })
	assert.equal(calls.filter(([name]) => name === 'open').length, before)
	assert.match(one('#quality').title, /Hi-Res.*离线/)
})

test('外链播放后播放页和我喜欢共用原曲标识，取消再收藏头插且不重复', async (t) => {
	const imported = {
		title: '外部1',
		song: { ...outside(1), key: 'external::1' },
	}

	const lists = [{ name: '我喜欢', items: [song(2), imported, song(3)] }]

	const { click, nav, one, all } = await start(
		t,
		{ lists },
		{ chartMatches: () => [{ score: 99, track: song(7) }] },
	)

	await nav('liked')
	await click(all('.row button.grow')[1])

	assert.equal(one('#barHeart'), null)

	const heart = () =>
		one('#now [data-action=heart]').getAttribute('aria-pressed')

	await click('#mini')
	assert.equal(heart(), 'true')
	await click('#now [data-action=heart]')
	assert.equal(heart(), 'false')
	await click('#collapse')
	assert.equal(all('.row').length, 2)
	await click('#mini')
	await click('#now [data-action=heart]')
	assert.equal(heart(), 'true')
	assert.deepEqual(
		lists[0].items.map((x) => x.title),
		['外部1', '曲目2', '曲目3'],
	)
	assert.equal(lists[0].items[0].song.key, imported.song.key)
	await click('#collapse')
	await click('.row [data-action=heart]')
	assert.equal(heart(), 'false')
})

test('随机播放 A → C → B 连续回退，历史耗尽不随机，切换到顺序后恢复原逻辑', async (t) => {
	const { w, click, one } = await start(t, {
		queue: rows(3),
		index: 0,
		mode: 3,
	})

	w.Math.random = () => 0.9
	const title = () => one('#mini b').textContent
	await click('#play')
	await click('#next')
	assert.equal(title(), '曲目3')
	await click('#next')
	assert.equal(title(), '曲目2')
	await click('#prev')
	assert.equal(title(), '曲目3')
	await click('#prev')
	assert.equal(title(), '曲目1')
	await click('#prev')
	assert.equal(title(), '曲目1')
	await click('#mode')
	await click('#prev')
	assert.equal(title(), '曲目3')
})

test('队列弹窗直接移动、拖放和移除，不重播，随机回退跳过已移除的曲目', async (t) => {
	const { w, click, all, one, calls, audio } = await start(t, {
		queue: rows(3),
		index: 0,
		mode: 3,
	})

	w.Math.random = () => 0.9
	await click('#play')
	await click('#next')
	await click('#next')
	audio.currentTime = 19
	const count = () => calls.filter((c) => c[0] === 'open').length
	const before = count()
	await click('#mini')
	await click('#queue')
	await click(all('.queue-up')[1])
	assert.ok(
		one('.queue-entry:first-child .queue-song').classList.contains('active'),
	)
	const drag = { dataTransfer: { setData() {} }, preventDefault() {} }
	one('.queue-song').ondragstart(drag)
	all('.queue-entry')[2].ondrop(drag)
	assert.deepEqual(
		all('.queue-song b').map((b) => b.textContent),
		['曲目1', '曲目3', '曲目2'],
	)
	await click(all('.queue-remove')[1])
	assert.equal(count(), before)
	assert.equal(audio.currentTime, 19)
	assert.ok(!audio.paused && one('#upNext').open)
	await click('#closeQueue')
	await click('#prev')
	assert.equal(one('#mini b').textContent, '曲目1')
})

test('Windows 封面单击进入全屏歌词，同次点击不退出，鼠标键盘退出不影响播放', async (t) => {
	const { w, click, one, audio, calls } = await start(
		t,
		{ queue: rows(1), index: 0 },
		{
			videoText: () => ({ subs: [{ lan: 'zh', subtitle_url: 'test' }] }),
			subtitle: () => ({
				body: [
					{ from: 0, to: 2, content: '第一行' },
					{ from: 2, to: 10, content: '第二行' },
				],
			}),
		},
	)

	const doc = w.document
	const stage = one('#panel')
	stage.requestFullscreen = async () => {
		doc.fullscreenElement = stage
		doc.dispatchEvent(new w.Event('fullscreenchange'))
	}

	doc.exitFullscreen = async () => {
		doc.fullscreenElement = null
		doc.dispatchEvent(new w.Event('fullscreenchange'))
	}

	await click('#play')
	await click('#mini')
	audio.currentTime = 3

	for (const event of [
		new w.KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }),
		new w.MouseEvent('click'),
		new w.Event('pointerdown'),
		new w.MouseEvent('contextmenu'),
	]) {
		await click('#sleeve')
		assert.equal(doc.fullscreenElement, stage)
		assert.ok(doc.body.classList.contains('immersive'))
		one('#sleeve').dispatchEvent(
			new w.MouseEvent('mousemove', { bubbles: true, screenX: 22 }),
		)
		w.dispatchEvent(new w.Event('wheel'))
		assert.ok(doc.body.classList.contains('immersive'))
		await new Promise((resolve) => w.setTimeout(resolve, 130))
		assert.ok(one('#lyric1.active'))
		w.dispatchEvent(event)
		await tick()
		assert.equal(doc.fullscreenElement, null)
		assert.ok(
			doc.body.classList.contains('expanded') &&
				!doc.body.classList.contains('immersive'),
		)
		assert.ok(!audio.paused)
		assert.equal(audio.currentTime, 3)
	}

	assert.equal(calls.filter((c) => c[0] === 'open').length, 1)
})

test('右键封面只确认下载当前封面图片，取消不保存，也不触发屏保', async (t) => {
	const { one, w, click, calls, submit } = await start(t, {
		queue: [{ ...song(1), cover: 'https://i0.hdslb.com/example.png' }],
		index: 0,
	})

	await click('#mini')

	const open = () =>
		one('#sleeve').dispatchEvent(
			new w.MouseEvent('contextmenu', { button: 2, cancelable: true }),
		)

	open()
	assert.equal(one('#heading').textContent, '下载当前封面图片？')
	assert.ok(!w.document.body.classList.contains('immersive'))
	await click('#dismiss')
	assert.equal(calls.filter((c) => c[0] === 'saveCover').length, 0)
	open()
	await submit({})
	assert.equal(calls.filter((c) => c[0] === 'saveCover').length, 1)
	assert.equal(calls.filter((c) => c[0] === 'download').length, 0)
})

test('设置的数据保存位置可更改及恢复默认，开始前保存最新音乐库', async (t) => {
	const location = { root: '旧目录', defaultDir: '旧目录', migrating: false }

	const { click, one, nav, calls } = await start(
		t,
		{},
		{
			dataLocation: () => location,
			changeDataLocation: (reset) => ({
				...location,
				root: reset ? '旧目录' : '新目录',
			}),
		},
	)

	await nav('settings')
	await click('#sections button:nth-child(4)')
	assert.ok(one('#resetData').disabled)
	await click('#moveData')
	assert.match(one('#dataPath').textContent, /新目录/)
	assert.equal(calls.at(-2)[0], 'save')
	assert.equal(calls.at(-1)[0], 'changeDataLocation')
	await click('#resetData')
	assert.match(one('#dataPath').textContent, /旧目录/)
})

test('同步按远端列表替换、去重，失败保留当前列表', async (t) => {
	let result = [{ kind: 'season', id: 1, title: '旧' }]

	const { nav, click, one, all } = await start(
		t,
		{},
		{
			account: () => ({ mid: 1, name: '测试' }),
			browse: () => {
				if (!result) throw Error('网络断开')

				return result
			},
		},
	)

	await nav('bili')
	result = null
	await click('.sync-bili')
	assert.equal(one('.cover-card b').textContent, '旧')
	assert.equal(one('.sync-bili').disabled, false)
	result = Array.from({ length: 2 }, () => ({
		kind: 'season',
		id: 2,
		title: '新',
	}))
	await click('.sync-bili')
	assert.deepEqual(
		all('.cover-card b').map((b) => b.textContent),
		['新'],
	)
	result = []
	await click('.sync-bili')
	assert.equal(one('.cover-card'), null)
})

test('歌单删除需二次确认，取消保留，内置我喜欢无删除按钮', async (t) => {
	const lists = [
		{ name: '我喜欢', items: [] },
		{ name: '临时', items: [song(1)] },
	]

	const { nav, click, one, submit } = await start(t, { lists })

	await nav('liked')
	assert.equal(one('button.danger'), null)
	await nav('mine')
	await click('.cover-card')
	await click('button.danger')
	one('dialog[open]').close('cancel')
	await tick()
	assert.equal(lists.length, 2)
	await click('button.danger')
	await submit({})
	assert.equal(one('.cover-card'), null)
	assert.deepEqual(
		lists.map((l) => l.name),
		['我喜欢'],
	)
})

const season = (id) => ({ id, title: String(id), kind: 'season' })

test('订阅同步跨页去重，第二页失败不提交第一页', async (t) => {
	let fail = true

	const { nav, click, all } = await start(
		t,
		{},
		{
			account: () => ({ mid: 1 }),
			browse: (_kind, _id, n, sync) => {
				if (!sync) return [season(9)]

				if (n === 1) return { items: [season(1)], more: true }

				if (fail) throw Error('断网')

				return { items: [season(1), season(2)], more: false }
			},
		},
	)

	const titles = () => all('.cover-card b').map((x) => x.textContent)

	await nav('bili')
	await click('.sync-bili')
	assert.deepEqual(titles(), ['9'])
	fail = false
	await click('.sync-bili')
	assert.deepEqual(titles(), ['1', '2'])
})

for (const score of [0, 100]) {
	test('失效换源保留原歌名、收藏与歌单位置，候选分数 ' + score, async (t) => {
		const tracks = rows(3)

		const lists = [
			{ name: '我喜欢', items: tracks },
			{ name: '歌单', items: [tracks[2], tracks[1]] },
		]

		const before = structuredClone(lists)

		const { click, nav, all, one, submit, audio, calls } = await start(
			t,
			{ lists },
			{
				open: (track) => {
					if (track.bvid === song(2).bvid) throw Error('B 站错误 -404')

					return { track, src: 'bbmedia://audio/alternative' }
				},
				chartMatches: () => [
					{
						score,
						track: { ...song(4), videoTitle: '测试视频' },
						author: '作者',
					},
				],
			},
		)

		await nav('liked')
		await click(all('.row .grow')[1])

		if (!score) {
			assert.equal(one('dialog').open, true)
			assert.equal(audio.src, '')
			await submit({ index: '0' })
		}

		assert.equal(audio.src, 'bbmedia://audio/alternative')
		assert.equal(one('#mini b').textContent, '曲目2')
		assert.deepEqual(lists, before)
		await click(all('.row .grow')[1])
		assert.equal(calls.filter((c) => c[0] === 'chartMatches').length, 1)
	})
}

test('请求超时不触发音源替换', async (t) => {
	const { click, nav, calls } = await start(
		t,
		{ lists: [{ name: '我喜欢', items: rows(1) }] },
		{
			open: () => {
				throw Error('请求超时')
			},
		},
	)

	await nav('liked')
	await click('.row .grow')
	assert.ok(!calls.some((c) => c[0] === 'chartMatches'))
})

test('超限清理跳过用户保护的离线文件', async (t) => {
	const tracks = rows(2)

	const { nav, click, all, submit, calls } = await start(
		t,
		{ downloads: tracks, pinned: [tracks[0].bvid + ':1'] },
		{
			cacheUsage: () => ({
				images: 0,
				files: tracks.map(() => ({ size: 1048576, date: 1 })),
			}),
		},
	)

	await nav('settings')
	await click(all('button').find((b) => b.textContent === '缓存管理中心'))
	await submit({ limit: '1', age: '0' })
	assert.deepEqual(
		calls.filter((c) => c[0] === 'remove').map((c) => c[1].bvid),
		[tracks[1].bvid],
	)
})

test('智能歌单切换和自定义筛选不修改歌曲列表', async (t) => {
	const tracks = [{ ...song(1), addedAt: Date.now() }, song(2)]
	const lists = [{ name: '我喜欢', items: tracks }]

	const { nav, click, all, submit } = await start(t, {
		lists,
		history: [{ t: song(1), date: Date.now(), seconds: 10 }],
	})

	const tab = (name) => all('button').find((b) => b.textContent === name)
	await nav('local')
	await click(tab('智能歌单'))
	assert.deepEqual(
		all('.row b').map((el) => el.textContent),
		['曲目1'],
	)
	await click(tab('从未播放'))
	assert.deepEqual(
		all('.row b').map((el) => el.textContent),
		['曲目2'],
	)
	await click(tab('最近常听'))
	assert.equal(all('.row').length, 0)
	await click(tab('筛选'))
	await submit({ days: '3', minimum: '1', query: '作者' })
	assert.deepEqual(
		all('.row b').map((el) => el.textContent),
		['曲目1'],
	)
	assert.equal(lists[0].items.length, 2)
})

test('首启弹窗确认、设置回看和更新步骤', async (t) => {
	let seen = false

	const handlers = {
		needsNotes: () => !seen,
		ackNotes: () => {
			seen = true
		},
		update: (action) =>
			action === 'check'
				? { version: '3.0.0', size: 100, notes: '<img src=x>新功能' }
				: null,
	}

	const { one, all, click, nav } = await start(t, { dark: true }, handlers)
	assert.equal(one('dialog').open, true)
	assert.match(one('#heading').textContent, /更新记录 · v/)
	assert.ok(one('body').classList.contains('dark'))
	await click('#modal .primary')
	assert.equal(seen, true)
	assert.equal((await start(t, {}, handlers)).one('dialog').open, false)
	await nav('settings')
	await click('#sections button:last-child')
	await click('#releaseUpdate .primary')
	assert.match(one('#releaseUpdate').textContent, /新功能/)
	assert.equal(all('#releaseUpdate img').length, 0)
	await click('#releaseUpdate .primary')
	assert.match(one('#releaseUpdate').textContent, /退出并安装/)
	await click('#releaseUpdate button:nth-child(2)')
	assert.equal(one('dialog').open, true)
})
