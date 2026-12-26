import { decode } from 'he'

import { normalizeChapters } from '@/features/player/utils/chapters'
import { bilibiliApi as bili } from '@/lib/api/bilibili/api'
import { av2bv } from '@/lib/api/bilibili/utils'
import { kugouApi } from '@/lib/api/kugou/api'
import { neteaseApi } from '@/lib/api/netease/api'
import { qqMusicApi } from '@/lib/api/qqmusic/api'
import { externalPlaylistService as external } from '@/lib/services/externalPlaylistService'
import { loadMusicChart } from '@/lib/services/musicChart'
import { importTitle } from '@/lib/utils/importTitle'
import { parseExternalPlaylistInfo } from '@/lib/utils/playlistUrlParser'
import { parseDurationString } from '@/utils/time'

import { fetch, bilibiliApiClient } from './bridge'

const providers = { netease: neteaseApi, qqmusic: qqMusicApi, kugou: kugouApi }
export async function unwrap(promise) {
	const result = await promise
	if (result.isErr()) throw result.error
	return result.value
}
function track(v, song) {
	const { title, videoTitle } = importTitle(
		song?.title || '',
		decode(v.title || ''),
	)
	return {
		bvid: v.bvid || v.bv_id,
		title,
		videoTitle,
		artist:
			song?.artists?.join(' / ') ||
			v.author ||
			v.owner?.name ||
			v.upper?.name ||
			'',
		mid: v.mid || v.owner?.mid || v.upper?.mid,
		cover: (song?.coverUrl || v.pic || v.cover || '').replace(
			/^(http:)?\/\//,
			'https://',
		),
		duration:
			typeof v.duration === 'string'
				? parseDurationString(v.duration)
				: v.duration || 0,
		album: song?.album,
	}
}
const tracks = (items) =>
	(items || []).map((v) => track(v)).filter((t) => t.bvid)
export async function resolve(t) {
	if (!/^BV[a-zA-Z0-9]{10}$/.test(t.bvid)) throw Error('无效的 BV 号')
	if (Number.isSafeInteger(t.cid) && t.cid > 0) return t
	const info = await unwrap(bili.getVideoDetails(t))
	return {
		...t,
		cid: info.cid || info.pages[0].cid,
		duration: info.pages[0]?.duration || t.duration,
	}
}
async function search(query, page = 1) {
	let q = query.trim()
	const short = q.match(/https?:\/\/b23\.tv\/([\w-]+)/i)
	if (short) {
		const r = await fetch('https://b23.tv/' + short[1], { redirect: 'manual' })
		q = r.headers.get('location') || ''
		if (!q) throw Error('短链接已失效')
	}
	const bv = q.match(/BV[a-zA-Z0-9]{10}/i)?.[0],
		av = q.match(/(?:^|\/)av(\d+)/i)?.[1]
	if (bv || av) {
		const bvid = bv ? 'BV' + bv.slice(2) : av2bv(Number(av))
		const info = await unwrap(bili.getVideoDetails({ bvid }))
		const part = Number(q.match(/[?&]p=(\d+)/)?.[1])
		return info.pages
			.filter((p) => !part || p.page === part)
			.map((p) => ({
				...track(info),
				cid: p.cid,
				part: p.page,
				duration: p.duration,
				title: info.pages.length === 1 ? info.title : p.part,
			}))
	}
	return tracks((await unwrap(bili.searchVideos({ keyword: q, page }))).result)
}
export async function stream(t, quality) {
	const resolved = await resolve(t)
	const source = await unwrap(
		bili.getAudioStream({
			...resolved,
			audioQuality: Number(quality) || 30280,
			enableHiRes: quality === 'flac',
			enableDolby: false,
		}),
	)
	const url = new URL(source.url)
	if (
		url.protocol !== 'https:' ||
		!/\.(bilivideo\.(com|cn)|bilibili\.com|hdslb\.com)$/i.test(url.hostname)
	)
		throw Error('音频地址不可用')
	return {
		resolved,
		url: url.href,
		quality: source.quality,
		volume: source.volume,
	}
}
let matching
export const catalog = {
	async chart(previous, refresh) {
		const snapshot = await loadMusicChart(previous, refresh)
		return {
			...snapshot,
			items: snapshot.items.map((v) => ({
				...track(v),
				aid: v.aid,
				pubdate: v.pubdate,
				stat: v.stat,
				tname: v.tname,
				owner: v.owner,
				pic: v.pic,
			})),
		}
	},
	search,
	async account() {
		const user = await unwrap(bili.getNavInfo())
		return user.isLogin ? { mid: user.mid, name: user.uname } : null
	},
	async browse(kind, id, page = 1) {
		const mid = Number(id)
		switch (kind) {
			case 'fav':
				return (await unwrap(bili.getFavoritePlaylists({ userMid: mid }))).map(
					(f) => ({ title: f.title, id: f.id, kind: 'folder', cover: f.cover }),
				)
			case 'folder':
				return tracks(
					(
						await unwrap(
							bili.getFavoriteListContents({ favoriteId: mid, pn: page }),
						)
					).medias,
				)
			case 'subs':
				return (
					await unwrap(bili.getCollectionsList({ mid, pageNumber: page }))
				).list.map((f) => ({
					title: f.title,
					id: f.id,
					kind: f.attr === 22 ? 'folder' : 'season',
					cover: f.cover,
				}))
			case 'season':
				return tracks(
					(
						await unwrap(
							bilibiliApiClient.get({
								endpoint: '/x/space/fav/season/list',
								params: { season_id: mid, pn: page, ps: 20 },
							}),
						)
					).medias,
				)
			case 'later':
				return tracks((await unwrap(bili.getToViewVideoList())).list)
			case 'following':
				return (
					(await unwrap(bili.getFollowings({ mid, pn: page }))).list || []
				).map((u) => ({ title: u.uname, id: u.mid, kind: 'up', cover: u.face }))
			case 'up':
				return tracks(
					(
						await unwrap(bili.getUserUploadedVideos({ mid, pn: page }))
					).list.vlist.map((v) => ({ ...v, duration: v.length })),
				)
			default:
				throw Error('未知列表')
		}
	},
	async like(bvid, like) {
		await unwrap(bili.thumbUpVideo({ bvid, like }))
	},
	async favorite(bvid, id) {
		await unwrap(
			bili.dealFavoriteForOneVideo({
				bvid,
				addToFavoriteIds: [String(Number(id))],
				delInFavoriteIds: [],
			}),
		)
	},
	async comments(bvid, next = 0) {
		const data = await unwrap(bili.getComments({ bvid, next }))
		return {
			next: data.cursor?.is_end ? null : data.cursor?.next,
			items: (data.replies || []).map((r) => ({
				author: r.member.uname,
				text: r.content.message,
			})),
		}
	},
	async podcast(t) {
		const resolved = await resolve(t)
		const info = await unwrap(bili.getWebPlayerInfo(resolved))
		return {
			chapters: normalizeChapters(info.view_points, resolved.duration),
			subs: (info.subtitle?.subtitles || []).map((s) => ({
				name: s.lan_doc,
				url: s.subtitle_url,
			})),
		}
	},
	async subtitle(url) {
		return (await unwrap(bili.getSubtitle({ url }))).body
	},
	async playlist(text) {
		const input = parseExternalPlaylistInfo(text) || {
			source: 'qq',
			id: text.match(/qq\.com\/.*playlist\/(\d+)/)?.[1],
		}
		if (!input.id) throw Error('请粘贴带歌单 ID 的网易云或 QQ 音乐链接')
		const result = await unwrap(
			external.fetchExternalPlaylist(input.id, input.source),
		)
		if (!result.tracks.length) throw Error('歌单不可访问或没有歌曲')
		return result
	},
	cancel() {
		matching?.abort()
	},
	async match(songs, progress) {
		matching?.abort()
		const controller = new AbortController()
		matching = controller
		const res = await external.matchExternalPlaylist(
			songs,
			(n, total, { track: song, matchedVideo: v }, i) =>
				progress({ i, n, total, video: v ? track(v, song) : null }),
			{ signal: controller.signal },
		)
		if (res.isErr() && !controller.signal.aborted) throw res.error
	},
	async lyrics(q, seconds, source = 'auto') {
		for (const [name, provider] of Object.entries(providers)) {
			if (source !== 'auto' && name !== source) continue
			try {
				const lyrics = await unwrap(
					provider.searchBestMatchedLyrics(q, seconds * 1000),
				)
				if (lyrics?.lrc?.trim()) return { ...lyrics, source: name }
			} catch {
				continue
			}
		}
		throw Error('未匹配到歌词，可手动搜索或粘贴 LRC')
	},
	async candidates(q, source) {
		const result = await Promise.allSettled(
			Object.entries(providers)
				.filter(([name]) => source === 'auto' || name === source)
				.map(([name, p]) =>
					unwrap(
						name === 'netease'
							? p.search({ keywords: q, limit: 10 })
							: p.search(q, 10),
					),
				),
		)
		return result.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
	},
	async lyricItem({ source, remoteId }) {
		if (!Object.hasOwn(providers, source) || !/^[a-zA-Z0-9]+$/.test(remoteId))
			throw Error('无效歌词编号')
		const p = providers[source]
		return { ...p.parseLyrics(await unwrap(p.getLyrics(remoteId))), source }
	},
}
