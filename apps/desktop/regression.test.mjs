import assert from 'node:assert/strict'
import { test } from 'node:test'

import { build } from 'esbuild'
import { err, ok } from 'neverthrow'

import { importTitle } from '../mobile/src/lib/utils/importTitle.ts'
import { listQueue, nextQueue } from '../mobile/src/lib/utils/listQueue.ts'
import { rankMusic } from '../mobile/src/lib/utils/musicRank.ts'
import { sameSongTitle } from '../mobile/src/lib/utils/songTitle.ts'

import { sameTitle, cachedLyrics, exactLyrics } from './src/lyrics.mjs'
import { serveMedia } from './src/media.mjs'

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
