import { decode } from 'he'

import { bilibiliApi } from '@/lib/api/bilibili/api'
import { kugouApi } from '@/lib/api/kugou/api'
import { neteaseApi } from '@/lib/api/netease/api'
import { qqMusicApi } from '@/lib/api/qqmusic/api'
import type { ChartSong } from '@/lib/utils/musicRank'
import { searchNames } from '@/lib/utils/musicRank'
import type { BilibiliSearchVideo } from '@/types/apis/bilibili'
import { parseDurationString } from '@/utils/time'

export { searchNames }

export type MusicSource = keyof typeof searchNames

type Provider = Exclude<MusicSource, 'all' | 'up'>

export type SearchSong = ChartSong & {
	key: string
	source: Provider
	video?: BilibiliSearchVideo
}

export interface Uploader {
	id: number
	title: string
	cover: string
	fans: number
}

const clean = (s: string) =>
	decode(s || '')
		.replace(/<\/?em\b[^>]*>/gi, '')
		.trim()

const cover = (s?: string) => (s || '').replace(/^(http:)?\/\//, 'https://')
const limit = 20

const adapters = {
	netease: (q: string, page: number, signal: AbortSignal) =>
		neteaseApi.search(
			{ keywords: q, limit, offset: (page - 1) * limit },
			signal,
		),
	qqmusic: (q: string, page: number, signal: AbortSignal) =>
		qqMusicApi.search(q, limit, signal, page),
	kugou: (q: string, page: number, signal: AbortSignal) =>
		kugouApi.search(q, limit, signal, page),
}

async function load(
	source: Provider,
	q: string,
	page: number,
	signal: AbortSignal,
): Promise<{ items: SearchSong[]; more: boolean }> {
	if (source === 'bilibili') {
		const r = await bilibiliApi.searchVideos({ keyword: q, page, signal })

		if (r.isErr()) throw r.error

		return {
			more: page < r.value.numPages,
			items: r.value.result.map((v, i) => ({
				source,
				key: source + ':' + v.bvid,
				rank: i + 1,
				title: clean(v.title),
				artists: [clean(v.author)],
				album: '',
				coverUrl: cover(v.pic),
				duration: parseDurationString(v.duration) * 1000,
				video: { ...v, title: clean(v.title), author: clean(v.author) },
			})),
		}
	}

	const result = await adapters[source](q, page, signal)

	if (result.isErr()) throw result.error

	return {
		more: result.value.length >= limit,
		items: result.value.map((v, i) => ({
			source,
			key: source + ':' + v.remoteId,
			rank: i + 1,
			title: clean(v.title),
			artists: [clean(v.artist)],
			album: v.album || '',
			coverUrl: cover(v.coverUrl),
			duration: Math.round(v.duration * 1000),
		})),
	}
}

export interface SearchResult {
	songs: SearchSong[]
	users: Uploader[]
	failed: string[]
	more: boolean
}

export async function searchMusicPage(
	q: string,
	source: MusicSource,
	page: number,
	parent?: AbortSignal,
): Promise<SearchResult> {
	const controller = new AbortController()
	const cancel = () => controller.abort()

	if (parent?.aborted) cancel()
	parent?.addEventListener('abort', cancel)
	const signal = controller.signal
	const timer = setTimeout(cancel, 8500)
	const failed: string[] = []
	const users: Uploader[] = []
	const songs: SearchSong[] = []

	// 部分原生网络库延迟响应 abort，界面仍应按时返回已成功的平台。
	const abort = new Promise<never>((_, reject) =>
		signal.addEventListener('abort', () => reject(Error('请求已取消或超时')), {
			once: true,
		}),
	)

	try {
		if (signal.aborted) throw Error('请求已取消')

		if (source === 'up') {
			const r = await Promise.race([
				bilibiliApi.searchUsers({ keyword: q, page, signal }),
				abort,
			])

			if (r.isErr()) throw r.error

			for (const u of r.value.result ?? [])
				users.push({
					id: u.mid,
					title: clean(u.uname),
					cover: cover(u.upic),
					fans: u.fans,
				})

			return { songs, users, failed, more: page < r.value.numPages }
		}

		const providers: Provider[] =
			source === 'all' ? ['bilibili', 'qqmusic', 'netease', 'kugou'] : [source]

		const result = await Promise.allSettled(
			providers.map((p) => Promise.race([load(p, q, page, signal), abort])),
		)

		if (parent?.aborted) throw Error('请求已取消')

		const pages = result.map((r, i) => {
			if (r.status === 'fulfilled') return r.value.items
			failed.push(searchNames[providers[i]])

			return []
		})

		const seen = new Set<string>()

		for (let i = 0; i < Math.max(...pages.map((p) => p.length)); i++)
			for (const batch of pages) {
				const song = batch[i]

				if (!song?.title || seen.has(song.key)) continue
				seen.add(song.key)
				songs.push({ ...song, rank: songs.length + 1 })
			}

		return {
			songs,
			users,
			failed,
			more: result.some((r) => r.status === 'fulfilled' && r.value.more),
		}
	} finally {
		clearTimeout(timer)
		parent?.removeEventListener('abort', cancel)
	}
}
