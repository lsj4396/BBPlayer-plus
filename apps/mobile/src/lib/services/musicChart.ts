import { bilibiliApi } from '@/lib/api/bilibili/api'
import type { ChartSnapshot, Entry } from '@/lib/utils/musicRank'

// 只根据公开元数据筛选，不分析音轨。综合分区需要额外的歌曲线索。
function isSongVideo(title: string, category: string, duration: number) {
	if (duration < 45 || duration > 1200) return false

	if (/教学|乐评|盘点|访谈|电台|资讯/.test(category)) return false

	if (
		/教程|教学|怎么唱|如何唱|乐评|盘点|访谈|音乐史|解说|reaction|扒谱|编曲分析|乐理|猜歌|听歌识曲|挑战赛|歌单推荐|排行榜|歌曲合集|一小时|纯享合集/i.test(
			title,
		)
	)
		return false

	if (
		/原创音乐|翻唱|演奏|音乐现场|VOCALOID|UTAU|音乐粉丝饭拍|^MV$|AI音乐/i.test(
			category,
		)
	)
		return true

	return /《.+》|翻唱|翻弹|原创曲|单曲|主题曲|片尾曲|插曲|演唱|歌词版|\b(mv|live|cover|ost|remix|official audio)\b/i.test(
		title,
	)
}

const day = 86400000

const musicCategory =
	/^(原创音乐|翻唱|演奏|音乐现场|VOCALOID·UTAU|音乐粉丝饭拍|MV|AI音乐|音乐综合|人力VOCALOID)$/i

export async function loadMusicChart(
	previous?: ChartSnapshot,
	refresh = false,
	signal?: AbortSignal,
) {
	const updated = Date.now()
	const age = (v: Entry) => updated - v.pubdate * 1000
	const pool = new Map<string, Entry>()

	for (const v of previous?.items ?? []) {
		if (age(v) >= 0 && age(v) <= 30 * day) pool.set(v.bvid, v)
	}

	const cached = [...pool.values()]

	if (
		!refresh &&
		previous &&
		!previous.stale &&
		updated >= previous.updated &&
		updated - previous.updated < 900000 &&
		cached.some((v) => age(v) <= 7 * day)
	)
		return { ...previous, items: cached }

	const fresh = new Set<string>()
	let fallback = false
	let fetched = 0
	let failure = ''

	function collect(items: Entry[], popular: boolean) {
		for (const v of items) {
			const { aid, bvid, title, pic, owner, duration, pubdate, tname, stat } = v

			// 新版分区榜也有跨区推荐，只采纳能确认属于音乐分区的视频。
			if (
				!bvid ||
				!owner ||
				!stat ||
				!title ||
				!duration ||
				!musicCategory.test(tname ?? '') ||
				!isSongVideo(title, tname ?? '', duration) ||
				!Number.isFinite(age(v)) ||
				age(v) < 0 ||
				age(v) > 30 * day
			)
				continue
			const { view, favorite, like, coin } = stat
			pool.set(bvid, {
				aid,
				bvid,
				title,
				pic,
				owner,
				duration,
				pubdate,
				tname,
				stat: { view, favorite, like, coin },
			})
			fetched++

			if (age(v) <= 7 * day) fresh.add(bvid)

			if (popular) fallback = true
		}
	}

	const result = await bilibiliApi.getPopularVideos({
		partition: '1003',
		signal,
	})

	if (result.isOk()) collect(result.value, false)
	else failure = result.error.message

	for (let page = 1; page <= 5 && fresh.size < 10; page++) {
		if (signal?.aborted) break
		const response = await bilibiliApi.getPopularPage(page, signal)

		if (response.isErr()) {
			failure ||= response.error.message
			break
		}

		collect(response.value, true)

		if (response.value.length < 50) break
	}

	if (signal?.aborted) throw Error('榜单请求已取消')

	if (!pool.size)
		throw Error(failure || '音乐区和全站热门中都没有近 30 天的合适投稿')

	// 仅命中本地缓存时，即使接口返回 200 也不能把旧快照标成刚刚刷新。
	if (!fetched && previous) return { ...previous, items: cached, stale: true }

	return { updated, items: [...pool.values()], fallback, stale: false }
}
