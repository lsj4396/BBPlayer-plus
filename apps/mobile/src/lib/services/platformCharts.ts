import { decode } from 'he'
import { fetch } from 'react-native-nitro-fetch'

import { bilibiliApi } from '@/lib/api/bilibili/api'
import type {
	PlatformChart,
	PlatformSource,
	ChartSong,
} from '@/lib/utils/musicRank'
import type { BilibiliSearchVideo } from '@/types/apis/bilibili'
import { parseDurationString } from '@/utils/time'

interface Artist {
	name: string
}

interface QQData {
	req?: {
		data?: {
			data?: { updateTime: string }
			songInfoList?: Array<{
				name: string
				singer: Artist[]
				album: { mid: string; name: string }
				interval: number
			}>
		}
	}
}

interface NeteaseData {
	result?: {
		updateTime: number
		tracks?: Array<{
			name: string
			artists: Artist[]
			album: { picUrl: string; name: string }
			duration: number
		}>
	}
}

interface KugouData {
	songs?: {
		list?: Array<{
			songname: string
			authors?: Array<{ author_name: string }>
			filename: string
			album_sizable_cover?: string
			duration: number
			rank_id_publish_date: string
		}>
	}
}

async function metadata<T>(url: string, referer: string, signal?: AbortSignal) {
	const response = await fetch(url, {
		headers: {
			Referer: referer,
			Accept: 'application/json',
			'User-Agent':
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
		},
		credentials: 'omit',
		signal,
	})

	if (!response.ok) throw Error('榜单请求失败 ' + response.status)

	// SAFETY: 每个平台仅解析所需的元数据，缺失曲目列表时由调用方回退到缓存。
	return response.json() as Promise<T>
}

const secureCover = (url?: string) =>
	url?.replace(/^http:/, 'https:') || undefined

const names = (artists: Artist[]) => artists.map((a) => a.name)

async function getSongs(source: PlatformSource, signal?: AbortSignal) {
	if (source === 'qq') {
		const data = JSON.stringify({
			comm: { ct: 24, cv: 0 },
			req: {
				module: 'musicToplist.ToplistInfoServer',
				method: 'GetDetail',
				param: { topid: 26, offset: 0, num: 100 },
			},
		})

		const result = await metadata<QQData>(
			'https://u.y.qq.com/cgi-bin/musicu.fcg?data=' + encodeURIComponent(data),
			'https://y.qq.com/',
			signal,
		)

		const list = result.req?.data

		return {
			date: list?.data?.updateTime,
			items: (list?.songInfoList ?? []).map((v, i) => ({
				rank: i + 1,
				title: v.name,
				artists: names(v.singer),
				album: v.album.name,
				duration: v.interval * 1000,
				coverUrl: v.album.mid
					? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' +
						v.album.mid +
						'.jpg'
					: undefined,
			})),
		}
	}

	if (source === 'netease') {
		const { result } = await metadata<NeteaseData>(
			'https://music.163.com/api/playlist/detail?id=3778678',
			'https://music.163.com/',
			signal,
		)

		return {
			date: result?.updateTime
				? new Date(result.updateTime + 8 * 3600000).toISOString().slice(0, 10)
				: undefined,
			items: (result?.tracks ?? []).slice(0, 100).map((v, i) => ({
				rank: i + 1,
				title: v.name,
				artists: names(v.artists),
				album: v.album.name,
				duration: v.duration,
				coverUrl: secureCover(v.album.picUrl),
			})),
		}
	}

	if (source !== 'kugou') throw Error('未知榜单')

	const pages = await Promise.all(
		[1, 2, 3, 4].map((page) =>
			metadata<KugouData>(
				'https://m.kugou.com/rank/info/?rankid=8888&page=' +
					page +
					'&json=true',
				'https://www.kugou.com/',
				signal,
			),
		),
	)

	const date = pages[0].songs?.list?.[0]?.rank_id_publish_date?.slice(0, 10)

	// 每页 30 首，跨期或缺页时不拼接错误名次。
	if (
		pages.some(
			(p, i) =>
				(p.songs?.list?.length ?? 0) < (i === 3 ? 10 : 30) ||
				p.songs?.list?.[0]?.rank_id_publish_date?.slice(0, 10) !== date,
		)
	)
		throw Error('酷狗榜单正在更新，请稍后刷新')

	return {
		date,
		items: pages
			.flatMap((p) => p.songs?.list ?? [])
			.slice(0, 100)
			.map((v, i) => ({
				rank: i + 1,
				title: v.songname,
				artists: v.authors?.length
					? v.authors.map((a) => a.author_name)
					: [v.filename.split(' - ')[0]],
				album: '',
				duration: v.duration * 1000,
				coverUrl: secureCover(v.album_sizable_cover?.replace('{size}', '400')),
			})),
	}
}

export async function loadPlatformChart(
	source: PlatformSource,
	previous?: PlatformChart,
	refresh = false,
	signal?: AbortSignal,
): Promise<PlatformChart> {
	const old =
		previous?.source === source && previous.items?.length ? previous : undefined

	if (old && !refresh && !old.stale && Date.now() - old.updated < 900000)
		return old

	try {
		const { date, items } = await getSongs(source, signal)

		const valid = items.filter(
			(v) => v.title?.trim() && v.artists.some(Boolean) && v.duration > 0,
		)

		if (!valid.length || (date && old?.date && date < old.date))
			throw Error('未取得有效榜单')

		return { source, items: valid, updated: Date.now(), date, stale: false }
	} catch (error) {
		if (signal?.aborted || !old) throw error

		return { ...old, stale: true }
	}
}

function normalize(text: string) {
	return text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

// 只在歌名、歌手和时长足够接近时直接使用，其他视频留给用户选版本。
export function scoreChartVideo(song: ChartSong, video: BilibiliSearchVideo) {
	const title = normalize(video.title)
	const track = normalize(song.title)

	const difference = Math.abs(
		parseDurationString(video.duration) - song.duration / 1000,
	)

	if (!track || !title.includes(track) || !(difference <= 25)) return 0
	const author = normalize(video.author)

	const singer = song.artists.some((a) => {
		const name = normalize(a)

		return name && (title.includes(name) || author.includes(name))
	})

	if (!singer) return 0

	for (const variant of [
		/翻唱|翻弹|弹唱|翻奏|指弹|钢琴版|吉他版|鼓谱|曲谱|简谱|扒谱|教学|架子鼓|cover/i,
		/live|现场/i,
		/伴奏|纯音乐|消音|无人声|卡拉OK|KTV|instrumental/i,
		/加速|慢放|降调|升调|remix/i,
		/串烧|合集|教程|解说|reaction/i,
	]) {
		if (variant.test(video.title) && !variant.test(song.title)) return 0
	}

	if (
		['26', '29', '31', '59'].includes(video.typeid) &&
		!/现场|live|翻唱|演奏|cover/i.test(song.title)
	)
		return 0
	const official = /官方|official/i.test(video.title) ? 12 : 0

	const audio = /歌词|纯享|音乐版|音频版|lyric|official audio/i.test(
		video.title,
	)
		? 6
		: 0

	return 100 - difference + official + audio
}

export async function chartCandidates(song: ChartSong, signal?: AbortSignal) {
	const result = await bilibiliApi.searchVideos({
		keyword: [song.title, ...song.artists].join(' '),
		page: 1,
		signal,
	})

	if (result.isErr()) throw result.error

	const items = result.value.result
		.map((v) => {
			const video = {
				...v,
				title: decode(v.title).replace(/<\/?em\b[^>]*>/gi, ''),
			}

			return { video, score: scoreChartVideo(song, video) }
		})
		.sort((a, b) => b.score - a.score)
		.slice(0, 12)

	if (!items.length) throw Error('B 站没有搜到可选视频')

	return items
}
