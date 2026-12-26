import type { BilibiliVideoDetails } from '@/types/apis/bilibili'

export type Entry = Pick<
	BilibiliVideoDetails,
	| 'aid'
	| 'bvid'
	| 'title'
	| 'pic'
	| 'owner'
	| 'duration'
	| 'pubdate'
	| 'tname'
	| 'stat'
>

export interface ChartSnapshot {
	updated: number
	items: Entry[]
}

const weights = { view: 45, favorite: 30, like: 15, coin: 10 }
const metrics = ['view', 'favorite', 'like', 'coin'] as const

export const chartNote =
	'B 站音乐区榜单及本机近期快照 · 按投稿时间筛选 · 累计播放 45% / 收藏 30% / 点赞 15% / 投币 10%'

// 分项对数归一化，避免播放量的数量级压过收藏等互动。
export function rankMusic(items: Entry[], days: 7 | 30, now = Date.now()) {
	const recent = items.filter((item) => {
		const age = now - item.pubdate * 1000

		return age >= 0 && age <= days * 86400000
	})

	const value = (v: Entry, k: keyof typeof weights) =>
		Math.log1p(Math.max(0, Number(v.stat?.[k]) || 0))

	const maximum = metrics.map(
		(k) => Math.max(0, ...recent.map((v) => value(v, k))) || 1,
	)

	return recent
		.map((v) => ({
			...v,
			score: metrics.reduce(
				(total, k, i) => total + (weights[k] * value(v, k)) / maximum[i],
				0,
			),
		}))
		.sort(
			(a, b) =>
				b.score - a.score ||
				b.pubdate - a.pubdate ||
				a.bvid.localeCompare(b.bvid),
		)
		.slice(0, 100)
}
