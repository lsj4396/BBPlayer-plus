import assert from 'node:assert/strict'
import { test } from 'node:test'

import { build } from 'esbuild'
import { err, ok } from 'neverthrow'

import {
	externalPlayUri,
	importSelection,
} from '../mobile/src/lib/utils/importSelection.ts'
import { importTitle } from '../mobile/src/lib/utils/importTitle.ts'
import { listQueue, nextQueue } from '../mobile/src/lib/utils/listQueue.ts'
import { rankMusic } from '../mobile/src/lib/utils/musicRank.ts'
import { parseExternalPlaylistInfo } from '../mobile/src/lib/utils/playlistUrlParser.ts'
import { sameSongTitle } from '../mobile/src/lib/utils/songTitle.ts'

import { sameTitle, cachedLyrics, exactLyrics } from './src/lyrics.mjs'
import { serveMedia } from './src/media.mjs'
import {
	completeExternalPlaylist,
	loadPlaylist,
	loadPopular,
	searchPlaylists,
	loadCharts,
	loadChartTracks,
} from './src/playlists.mjs'

const request = (range) =>
	new Request('bbmedia://audio/test', { headers: { Range: range } })

const remote = { urls: ['main'] }

const full = () =>
	new Response(Uint8Array.from([0, 1, 2, 3, 4, 5]), {
		headers: { 'Content-Length': '6' },
	})

test('CDN 接受 Range 时保留正确区间，不转发站点策略', async () => {
	const res = await serveMedia(request('bytes=2-'), remote, (_, init) => {
		assert.equal(init.headers.Range, 'bytes=2-')

		return new Response(Uint8Array.from([2, 3, 4, 5]), {
			status: 206,
			headers: {
				'Content-Range': 'bytes 2-5/6',
				'Cross-Origin-Resource-Policy': 'same-site',
			},
		})
	})

	assert.equal(res.status, 206)
	assert.equal(res.headers.get('Content-Length'), '4')
	assert.equal(res.headers.get('Cross-Origin-Resource-Policy'), null)
	assert.deepEqual([...(await res.bytes())], [2, 3, 4, 5])
})

test('CDN 忽略 Range、拒绝 Range 和主线路失败时仍精确返回字节', async () => {
	const calls = []

	const res = await serveMedia(
		request('bytes=2-4'),
		{ urls: ['main', 'backup'] },
		(url, init) => {
			calls.push([url, init.headers.Range])

			return url === 'main' || init.headers.Range
				? new Response(null, { status: 403 })
				: full()
		},
	)

	assert.equal(res.status, 206)
	assert.equal(res.headers.get('Content-Range'), 'bytes 2-4/6')
	assert.deepEqual([...(await res.bytes())], [2, 3, 4])
	assert.equal(calls.length, 4)
	const suffix = await serveMedia(request('bytes=-2'), remote, full)
	assert.deepEqual([...(await suffix.bytes())], [4, 5])
	const outside = await serveMedia(request('bytes=9-'), remote, full)
	assert.equal(outside.status, 416)
	assert.equal(outside.headers.get('Content-Range'), 'bytes */6')
})

test('原曲名保留版本标记，视频标题去掉搜索高亮', () => {
	assert.deepEqual(importTitle('原名 (Live)', '<em>视频</em>标题'), {
		title: '原名 (Live)',
		videoTitle: '视频标题',
	})
})

const entry = (
	bvid,
	days,
	stat = { view: 1, like: 2, coin: 3, favorite: 4 },
) => ({
	bvid,
	stat,
	pubdate: Math.floor(Date.now() / 1000) - days * 86400,
	title: '《测试曲》',
	tname: '翻唱',
	owner: { name: '测试' },
	duration: 120,
})

test('按投稿时间划分榜期，四项权重分别为 45、30、15、10', () => {
	const rows = ['view', 'favorite', 'like', 'coin'].map((k) =>
		entry(k, 1, { [k]: 100 }),
	)

	const list = [
		...rows,
		entry('older', 10),
		entry('future', -1),
		entry('expired', 31),
	]

	assert.deepEqual(
		rankMusic(list, 7).map((v) => Math.round(v.score)),
		[45, 30, 15, 10],
	)
	assert.equal(rankMusic(list, 30).length, 5)
})

// 打包实际服务，仅替换网络依赖，避免测试依赖 React Native 环境和外部接口。
async function chartModule() {
	const bundle = await build({
		entryPoints: ['apps/mobile/src/lib/services/musicChart.ts'],
		write: false,
		bundle: true,
		format: 'esm',
		external: ['@/lib/api/bilibili/api'],
	})

	const code = bundle.outputFiles[0].text.replace(
		/import .* from "@\/lib\/api\/bilibili\/api";/,
		'export const bilibiliApi = {};',
	)

	return import(
		'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
	)
}

test('主榜 -352 或过期时补全、去重，全部失败时保留缓存时间', async () => {
	const { bilibiliApi, loadMusicChart } = await chartModule()
	const failed = err(new Error('-352'))

	const cached = { updated: 1234, items: [entry('a', 2), entry('gone', 31)] }
	bilibiliApi.getPopularPage = () =>
		ok([
			entry('a', 1),
			entry('b', 3),
			{ ...entry('game', 1), tname: '单机游戏' },
		])

	for (const result of [failed, ok([entry('expired', 31)])]) {
		bilibiliApi.getPopularVideos = () => result
		const snapshot = await loadMusicChart(cached, true)
		assert.equal(snapshot.fallback, true)
		assert.deepEqual(
			snapshot.items.map((v) => v.bvid),
			['a', 'b'],
		)
	}

	bilibiliApi.getPopularPage = () => failed
	const stale = await loadMusicChart(cached, true)
	assert.equal(stale.stale, true)
	assert.equal(stale.updated, cached.updated)
	assert.equal(stale.items.length, 1)
	await assert.rejects(loadMusicChart(undefined, true), /-352/)
	await assert.rejects(
		loadMusicChart(cached, true, AbortSignal.abort()),
		/取消/,
	)
})

test('外部热榜按来源缓存，仅自动选取标题、歌手、版本和时长吻合的 B 站视频', async () => {
	const bundle = await build({
		entryPoints: ['apps/mobile/src/lib/services/platformCharts.ts'],
		write: false,
		bundle: true,
		format: 'esm',
		alias: { '@': process.cwd() + '/apps/mobile/src' },
		plugins: [
			{
				name: 'mock-api',
				setup(builder) {
					builder.onResolve(
						{
							filter: /^(@\/lib\/api\/bilibili\/api|react-native-nitro-fetch)$/,
						},
						(arg) => ({ path: arg.path, namespace: 'mock' }),
					)
					builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
						contents: `
				export const bilibiliApi = {}
				export const fetch = async () => { throw Error('offline') }
			`,
					}))
				},
			},
		],
	})

	const { scoreChartVideo, loadPlatformChart } = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0].text).toString('base64')
	)

	const song = { rank: 1, title: '原曲', artists: ['歌手甲'], duration: 163000 }

	const video = {
		title: '歌手甲《原曲》歌词版',
		author: '发布者',
		duration: '02:44',
		typeid: '130',
	}

	assert.ok(scoreChartVideo(song, video) > 0)

	for (const other of [
		{ duration: '03:30' },
		{ typeid: '31' },
		{ title: '歌手乙《原曲》' },
		{ title: '歌手甲 原曲 动态鼓谱' },
		{ title: '歌手甲 原曲 伴奏' },
	]) {
		assert.equal(scoreChartVideo(song, { ...video, ...other }), 0)
	}

	const previous = { items: [song], source: 'qq', updated: 1234 }
	assert.deepEqual(await loadPlatformChart('qq', previous, true), {
		...previous,
		stale: true,
	})
	await assert.rejects(loadPlatformChart('netease', previous, true), /offline/)
})

const key = (x) => x

test('列表从所选项开始，下一首前移时保持当前项，末尾插入不重复', () => {
	const list = listQueue(['A', 'B', 'C', 'D', 'E', 'A'], 'C', key)
	assert.deepEqual(list, ['A', 'B', 'C', 'D', 'E'])
	assert.deepEqual(listQueue(list, 'X', key), [])
	assert.deepEqual(nextQueue(list, 2, 'A', key), {
		queue: ['B', 'C', 'A', 'D', 'E'],
		index: 1,
	})
	assert.deepEqual(nextQueue(list, 2, 'E', key), {
		queue: ['A', 'B', 'C', 'E', 'D'],
		index: 2,
	})
	assert.deepEqual(nextQueue(list, 4, 'F', key), {
		queue: ['A', 'B', 'C', 'D', 'E', 'F'],
		index: 4,
	})
	assert.deepEqual(nextQueue(list, 4, 'E', key), { queue: list, index: 4 })
	assert.deepEqual(nextQueue([], 0, 'F', key), { queue: ['F'], index: 0 })
})

test('歌词严格保留版本名，失效缓存及同名候选失败时继续筛选', async () => {
	const track = { title: '测试 Ａ', artist: '甲' }

	for (const compare of [sameTitle, sameSongTitle]) {
		assert.equal(compare(track.title, ' 测试  a '), true)

		for (const title of ['测试', '测试 A (Live)', '测试 A 翻唱', ''])
			assert.equal(compare(track.title, title), false)
	}

	assert.equal(
		cachedLyrics(track, { source: 'netease', lrc: '旧缓存' }),
		undefined,
	)
	assert.equal(cachedLyrics(track, { lrc: '本地稿' }).lrc, '本地稿')
	const calls = []

	const result = await exactLyrics(
		track,
		['测试 A (Live)', '测试 A', '测试 A'].map((title, remoteId) => ({
			title,
			remoteId,
		})),
		async (song) => {
			calls.push(song.remoteId)

			return { lrc: song.remoteId === 1 ? '' : '测试' }
		},
		() => [{ startTime: 0, content: '样本' }],
		() => true,
	)

	assert.deepEqual(calls, [1, 2])
	assert.equal(result.data.matchedTitle, '测试 A')
})

test('聚合搜索隔离失败，跨平台保留同名项，按来源去重并透传分页和取消', async () => {
	const bundle = await build({
		entryPoints: ['apps/mobile/src/lib/services/musicSearch.ts'],
		bundle: true,
		write: false,
		format: 'esm',
		external: ['@/lib/api/*', '@/utils/time'],
	})

	const code = bundle.outputFiles[0].text
		.replace(
			/import \{ (\w+) \} from "@\/lib\/api\/[^"]+";/g,
			'export const $1 = {};',
		)
		.replace(
			/import .* from "@\/utils\/time";/,
			'const parseDurationString = ()=>60;',
		)

	const { searchMusicPage, neteaseApi, kugouApi, qqMusicApi, bilibiliApi } =
		await import(
			'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
		)

	const song = { title: '样本', artist: '测试', remoteId: '1', duration: 60 }
	let offset
	neteaseApi.search = async (args) => {
		offset = args.offset

		return ok([song, song])
	}

	qqMusicApi.search = async () => ok([song])
	kugouApi.search = async () => err(Error('offline'))
	bilibiliApi.searchVideos = async () => ok({ result: [] })
	const r = await searchMusicPage('样本', 'all', 2)
	assert.equal(offset, 20)
	assert.deepEqual(
		r.songs.map((s) => s.key),
		['qqmusic:1', 'netease:1'],
	)
	assert.deepEqual(r.failed, ['酷狗'])
	const controller = new AbortController()
	neteaseApi.search = () => new Promise(() => {})
	const pending = searchMusicPage('样本', 'netease', 1, controller.signal)
	controller.abort()
	await assert.rejects(pending, /取消/)
})

const jsonResponse = (data) => async () => Response.json(data)

test('热门歌单平台返回值统一映射，忽略无效 ID、重复歌单和空标题', async () => {
	const qq = await loadPopular(
		jsonResponse({
			data: {
				list: [
					{
						dissid: '100',
						dissname: '甲 &amp; 乙',
						creator: { name: '编辑' },
						imgurl: '//a.gtimg.cn/cover.jpg',
						listennum: 123,
					},
					{ dissid: '100', dissname: '重复' },
					{ dissid: 'null', dissname: '错误' },
					{ dissid: '21', dissname: '  ' },
				],
			},
		}),
		'qq',
	)

	assert.deepEqual(qq, [
		{
			id: '100',
			title: '甲 & 乙',
			author: '编辑',
			views: 123,
			count: 0,
			cover: 'https://a.gtimg.cn/cover.jpg',
		},
	])

	const kg = await loadPopular(
		jsonResponse({
			plist: {
				list: {
					info: [
						{
							specialid: 10,
							specialname: '示例',
							imgurl: 'http://p.kugou.com/{size}/p.jpg',
						},
					],
				},
			},
		}),
		'kugou',
	)

	assert.equal(kg[0].cover, 'https://p.kugou.com/400/p.jpg')

	const ne = await loadPopular(
		jsonResponse({
			playlists: [
				{ id: 9, name: '示例', trackCount: 35, creator: { nickname: '编辑' } },
			],
		}),
		'netease',
	)

	assert.equal(ne[0].count, 35)
	assert.equal(ne[0].author, '编辑')
	await assert.rejects(
		loadPopular(jsonResponse({}), 'bilibili'),
		/未知歌单平台/,
	)
	await assert.rejects(
		loadPlaylist(jsonResponse({}), 'qq', '3?fake'),
		/无效歌单/,
	)
	await assert.rejects(
		loadPlaylist(jsonResponse({}), 'bilibili', '33'),
		/无效歌单/,
	)
})

test('平台歌单详情保留歌名、合作歌手、版本和毫秒时长，按平台区分歌曲标识', async () => {
	const qq = await loadPlaylist(
		async (url) => {
			const data = JSON.parse(new URL(url).searchParams.get('data'))
			assert.equal(data.req.param.song_begin, 100)

			return Response.json({
				req: {
					data: {
						total_song_num: 225,
						songlist: [
							{
								mid: '12',
								name: '示例 (Live)',
								singer: [{ name: '甲' }, { name: '乙' }],
								album: { mid: 'album1' },
								interval: 190,
							},
						],
					},
				},
			})
		},
		'qq',
		'23',
		2,
	)

	assert.equal(qq.items[0].key, 'qqmusic:12')
	assert.equal(qq.items[0].title, '示例 (Live)')
	assert.deepEqual(qq.items[0].artists, ['甲', '乙'])
	assert.equal(qq.items[0].duration, 190000)
	assert.match(qq.items[0].coverUrl, /album1.jpg$/)
	assert.equal(qq.more, true)

	const kg = await loadPlaylist(
		jsonResponse({
			data: {
				info: [
					{
						hash: '12',
						filename: '甲 - 乙 - 丙',
						duration: 195,
						album_sizable_cover: '//p.kugou.com/{size}/1.jpg',
					},
				],
			},
		}),
		'kugou',
		'2',
	)

	assert.equal(kg.items[0].key, 'kugou:12')
	assert.equal(kg.items[0].title, '乙 - 丙')
	assert.deepEqual(kg.items[0].artists, ['甲'])
	assert.equal(kg.items[0].duration, 195000)
	assert.equal(kg.items[0].coverUrl, 'https://p.kugou.com/400/1.jpg')

	const net = await loadPlaylist(
		jsonResponse({
			result: {
				tracks: [
					{
						id: 12,
						name: '测试',
						artists: [{ name: '丙' }],
						album: { name: '专辑' },
						duration: 200000,
					},
				],
			},
		}),
		'netease',
		'5',
	)

	assert.equal(net.items[0].key, 'netease:12')
	assert.equal(net.items[0].duration, 200000)
	assert.equal(net.items[0].album, '专辑')
	assert.equal(net.more, false)
})

test('详情接口不可用时仅尝试同平台已有的歌单导入接口', async () => {
	const result = await loadPlaylist(
		jsonResponse({}),
		'qq',
		'99',
		1,
		async (id, source) => {
			assert.equal(source, 'qq')
			assert.equal(id, '99')

			return {
				tracks: [{ title: '回退', artists: ['歌手'], duration: 300000 }],
				playlist: { trackCount: 1 },
			}
		},
	)

	assert.equal(result.items[0].title, '回退')
	assert.equal(result.more, false)
})

test('酷狗列表和歌单详情的主入口失败后可回退到同平台的另一种响应', async () => {
	const hosts = []

	const fetch = async (url) => {
		hosts.push(new URL(url).hostname)

		if (url.includes('index&json=true'))
			return Response.json({
				plist: { list: { info: [{ specialid: 98, specialname: '示例' }] } },
			})

		if (url.includes('/plist/list/98?'))
			return Response.json({
				list: {
					list: {
						info: [{ hash: 'demo', filename: '甲 - 歌名', duration: 180 }],
					},
				},
			})

		return Response.json({}, { status: 503 })
	}

	const [item] = await loadPopular(fetch, 'kugou')
	const tracks = await loadPlaylist(fetch, 'kugou', item.id)
	assert.ok(hosts.every((host) => host.endsWith('.kugou.com')))
	assert.equal(tracks.items[0].title, '歌名')
	assert.equal(tracks.more, false)
})

test('按名称搜索歌单，按各平台规则传递页码，热门按数值降序', async () => {
	const examples = [
		[
			'qq',
			'page_no',
			'1',
			{
				data: {
					sum: 25,
					list: [
						{ dissid: 1, dissname: '乐队', song_count: 13, listennum: 99 },
					],
				},
			},
		],
		[
			'kugou',
			'page',
			'2',
			{
				status: 1,
				data: {
					total: 25,
					info: [
						{ specialid: 1, specialname: '乐队', songcount: 13, playcount: 99 },
					],
				},
			},
		],
		[
			'netease',
			'offset',
			'12',
			{
				result: {
					playlistCount: 25,
					playlists: [{ id: 1, name: '乐队', trackCount: 13, playCount: 99 }],
				},
			},
		],
	]

	for (const [source, param, number, response] of examples) {
		const r = await searchPlaylists(
			async (url) => {
				const params = new URL(url).searchParams
				assert.equal(params.get(param), number)
				assert.ok([...params.values()].includes('乐队 & 现场'))

				return Response.json(response)
			},
			source,
			'乐队 & 现场',
			2,
		)

		assert.equal(r.more, true)
		assert.equal(r.items[0].count, 13)
		assert.equal(r.items[0].views, 99)
	}

	const sorted = await loadPopular(
		jsonResponse({
			playlists: [
				{ id: 1, name: '甲', playCount: '90' },
				{ id: 2, name: '乙', playCount: '1000' },
				{ id: 3, name: '丙' },
			],
		}),
		'netease',
	)

	assert.deepEqual(
		sorted.map((v) => v.id),
		['2', '1', '3'],
	)
	await assert.rejects(searchPlaylists(jsonResponse({}), 'bilibili', '乐队', 1))
})

test('从动态榜单目录读取不同平台的 ID，榜单详情保留原序和分页', async () => {
	const qq = await loadCharts(
		jsonResponse({
			req: {
				data: {
					group: [
						{
							groupName: '巅峰榜',
							toplist: [
								{ topId: 27, title: '新歌榜' },
								{ topId: 27, title: '重复' },
							],
						},
					],
				},
			},
		}),
		'qq',
	)

	assert.equal(qq.length, 1)
	assert.equal(qq[0].author, '巅峰榜')

	const kg = await loadCharts(
		jsonResponse({
			rank: {
				list: [
					{
						rankid: 9,
						rankname: '地区榜',
						children: [{ rankid: 10, rankname: '子榜' }],
					},
				],
			},
		}),
		'kugou',
	)

	assert.equal(kg[1].title, '子榜')

	const net = await loadCharts(
		jsonResponse({ list: [{ id: 333, name: '原创榜' }] }),
		'netease',
	)

	assert.equal(net[0].id, '333')

	const detail = await loadChartTracks(
		async (url) => {
			const { req } = JSON.parse(new URL(url).searchParams.get('data'))
			assert.deepEqual(req.param, { topid: 27, offset: 100, num: 100 })

			return Response.json({
				req: {
					data: {
						data: { totalNum: 230 },
						songInfoList: [
							{ name: '乙', mid: '2' },
							{ name: '甲', mid: '1' },
						],
					},
				},
			})
		},
		'qq',
		qq[0].id,
		2,
	)

	assert.deepEqual(
		detail.items.map((s) => s.title),
		['乙', '甲'],
	)
	assert.equal(detail.more, true)
	await assert.rejects(loadChartTracks(jsonResponse({}), 'bilibili', '1'))
})

test('网易云仅返回少量曲目时，按歌单 ID 顺序补齐后续页', async () => {
	const trackIds = Array.from({ length: 102 }, (_, i) => ({ id: i + 1 }))

	const fetch = async (url) => {
		if (url.includes('/playlist/detail'))
			return Response.json({
				playlist: { tracks: [{ id: 1, name: '第一首' }], trackIds },
			})
		const ids = JSON.parse(new URL(url).searchParams.get('ids'))

		return Response.json({
			songs: ids.toReversed().map((id) => ({ id, name: '曲' + id })),
		})
	}

	const a = await loadPlaylist(fetch, 'netease', '111')
	const b = await loadPlaylist(fetch, 'netease', '111', 2)
	assert.equal(a.items.length, 100)
	assert.equal(a.items[0].title, '曲1')
	assert.equal(a.more, true)
	assert.equal(b.more, false)
	assert.deepEqual(
		b.items.map((t) => t.title),
		['曲101', '曲102'],
	)
})

test('QQ 歌单备用接口按平台 ID 区分同名、等长的两个版本', async () => {
	const result = await loadPlaylist(
		async (url) => {
			if (!url.includes('playlist_cp'))
				return Response.json({ req: { code: 40000 } })

			return Response.json({
				data: {
					cdlist: [
						{
							songnum: 2,
							songlist: ['one', 'two'].map((mid) => ({
								mid,
								name: '同名',
								interval: 180,
								singer: [{ name: '歌手' }],
							})),
						},
					],
				},
			})
		},
		'qq',
		'123',
	)

	assert.deepEqual(
		result.items.map((v) => v.key),
		['qqmusic:one', 'qqmusic:two'],
	)
})

test('两端解析歌单链接时区分歌曲、用户与歌单 ID，识别 QQ 路径和分享文案', () => {
	for (const [url, source, id] of [
		['分享 https://music.163.com/#/playlist?uid=4321&id=123', 'netease', '123'],
		['https://y.qq.com/n/ryqq/playlist/456?userid=911', 'qq', '456'],
		['https://y.qq.com/n/yqq/playsquare/789.html', 'qq', '789'],
		[
			'https://i.y.qq.com/n2/m/share/details/taoge.html?disstid=987',
			'qq',
			'987',
		],
	])
		assert.deepEqual(parseExternalPlaylistInfo(url), { source, id })

	for (const bad of [
		'https://music.163.com/song?id=234',
		'https://music.163.com/playlist?uid=123',
		'https://notqq.com/playlist/666',
	])
		assert.equal(parseExternalPlaylistInfo(bad), null)
})

test('长歌单按原顺序选曲和去重，音源请求保留特殊字符与多个歌手', () => {
	const songs = Array.from({ length: 321 }, (_, i) => ({
		title: '歌曲&?+' + i,
		artists: ['甲 & 乙', 'A+B'],
		album: '专辑#1',
		duration: 201600,
	}))

	const selected = importSelection([...songs, songs[0]], new Set([0, 1, 205]))
	assert.equal(selected.length, 319)
	assert.equal(selected[0], songs[2])
	assert.equal(selected.at(-1), songs[0])
	assert.equal(importSelection([...songs, songs[1]], new Set()).length, 321)
	assert.equal(importSelection(songs, new Set(songs.keys())).length, 0)
	const uri = new URL(externalPlayUri(selected[0]))
	assert.equal(uri.searchParams.get('song'), songs[2].title)
	assert.deepEqual(uri.searchParams.getAll('artist'), songs[2].artists)
	assert.equal(uri.searchParams.get('seconds'), '202')
	assert.equal(uri.searchParams.has('bvid'), false)
})

test('网易云详情截断时分页补全歌曲信息，不请求音源，保留原始顺序', async () => {
	const ids = Array.from({ length: 105 }, (_, i) => ({ id: i + 1 }))

	const original = {
		playlist: { title: '测试歌单', trackCount: 105 },
		tracks: [{ title: '首曲' }],
	}

	const urls = []

	const fetch = async (url) => {
		urls.push(url)

		if (url.includes('/playlist/detail'))
			return Response.json({ playlist: { trackIds: ids, tracks: [] } })
		const batch = JSON.parse(new URL(url).searchParams.get('ids'))

		return Response.json({
			songs: batch
				.toReversed()
				.map((id) => ({ id, name: '歌曲' + id, dt: 100000 })),
		})
	}

	const expanded = await completeExternalPlaylist(
		fetch,
		'netease',
		'900',
		original,
	)

	assert.equal(expanded.playlist, original.playlist)
	assert.deepEqual(
		expanded.tracks.map((t) => t.title),
		ids.map(({ id }) => '歌曲' + id),
	)
	assert.equal(urls.length, 3)
	assert.ok(
		urls.every(
			(url) =>
				url.includes('/playlist/detail') || url.includes('/song/detail/'),
		),
	)
	assert.equal(
		await completeExternalPlaylist(fetch, 'netease', '900', expanded),
		expanded,
	)
	assert.equal(urls.length, 3)
	assert.equal(
		await completeExternalPlaylist(
			async () => {
				throw Error('断网')
			},
			'netease',
			'900',
			original,
		),
		original,
	)
})
