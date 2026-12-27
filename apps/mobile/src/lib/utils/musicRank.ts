import type { BilibiliVideoDetails } from '@/types/apis/bilibili'
import type { GenericTrack } from '@/types/external_playlist'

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
	fallback?: boolean
	stale?: boolean
}

const weights = { view: 45, favorite: 30, like: 15, coin: 10 }
const metrics = ['view', 'favorite', 'like', 'coin'] as const

export const chartNote =
	'按投稿时间筛选音乐区榜单及本机快照，数据不足时从全站热门补充音乐视频。累计播放 45% / 收藏 30% / 点赞 15% / 投币 10%。'

export function chartStatus(snapshot: ChartSnapshot) {
	const source = snapshot.stale
		? '仅缓存'
		: snapshot.fallback
			? '含全站热门'
			: '音乐区'

	const date = new Date(snapshot.updated)

	const time = [date.getHours(), date.getMinutes()]
		.map((n) => String(n).padStart(2, '0'))
		.join(':')

	return (
		source + ' · ' + (date.getMonth() + 1) + '/' + date.getDate() + ' ' + time
	)
}

export function formatChartCount(value?: number) {
	if (value === undefined || !Number.isFinite(value) || value < 0) return '—'

	if (value >= 100_000_000) return (value / 100_000_000).toFixed(1) + '亿'

	return value >= 10_000 ? (value / 10_000).toFixed(1) + '万' : String(value)
}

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

export const chartSources = [
	{ id: 'bilibili', name: 'B 站', title: '热门歌曲榜' },
	{ id: 'qq', name: 'QQ 音乐', title: '热歌榜' },
	{ id: 'netease', name: '网易云音乐', title: '热歌榜' },
	{ id: 'kugou', name: '酷狗音乐', title: 'TOP500' },
] as const

export type ChartSource = (typeof chartSources)[number]['id']

export type PlatformSource = Exclude<ChartSource, 'bilibili'>

export type ChartSong = GenericTrack & { rank: number }

export interface PlatformChart {
	source: PlatformSource
	updated: number
	date?: string
	items: ChartSong[]
	stale: boolean
}

export function platformStatus(snapshot: PlatformChart) {
	const title = chartSources.find((s) => s.id === snapshot.source)?.title

	return [
		snapshot.stale ? '仅缓存' : '',
		title,
		snapshot.date,
		snapshot.items.length + ' 首',
	]
		.filter(Boolean)
		.join(' · ')
}

export const searchNames = {
	all: '聚合',
	bilibili: 'B 站',
	qqmusic: 'QQ 音乐',
	netease: '网易云',
	kugou: '酷狗',
	up: 'UP 主',
} as const
