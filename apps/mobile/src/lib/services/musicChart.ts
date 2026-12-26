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

export async function loadMusicChart(
	previous?: ChartSnapshot,
	refresh = false,
	signal?: AbortSignal,
) {
	const updated = Date.now()

	if (!refresh && previous?.items.length && updated - previous.updated < 900000)
		return { ...previous, stale: false }
	const result = await bilibiliApi.getPopularVideos({ partition: '3', signal })
	const pool = new Map<string, Entry>()

	for (const v of previous?.items ?? []) {
		if (updated - v.pubdate * 1000 <= 30 * 86400000) pool.set(v.bvid, v)
	}

	let count = 0

	if (result.isOk()) {
		for (const {
			aid,
			bvid,
			title,
			pic,
			owner,
			duration,
			pubdate,
			tname,
			stat,
		} of result.value) {
			if (
				!bvid ||
				!owner ||
				!stat ||
				!pubdate ||
				!duration ||
				!isSongVideo(title, tname ?? '', duration)
			)
				continue

			if (updated - pubdate * 1000 > 30 * 86400000 || pubdate * 1000 > updated)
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
			count++
		}
	}

	if (!count && !pool.size)
		throw Error(
			result.isErr() ? result.error.message : '音乐区暂时没有可用的榜单数据',
		)

	return {
		updated: count ? updated : (previous?.updated ?? 0),
		items: [...pool.values()],
		stale: !count,
	}
}
