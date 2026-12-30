import { decode } from 'he'

import { normalizeChapters } from '@/features/player/utils/chapters'
import { bilibiliApi as bili } from '@/lib/api/bilibili/api'
import { av2bv } from '@/lib/api/bilibili/utils'
import { kugouApi } from '@/lib/api/kugou/api'
import { neteaseApi } from '@/lib/api/netease/api'
import { qqMusicApi } from '@/lib/api/qqmusic/api'
import { externalPlaylistService as external } from '@/lib/services/externalPlaylistService'
import { searchMusicPage } from '@/lib/services/musicSearch'
import { chartCandidates } from '@/lib/services/platformCharts'
import { fetchGarbSkinAssetDeclaration } from '@/lib/theme/adapter'
import { importTitle } from '@/lib/utils/importTitle'
import { parseExternalPlaylistInfo } from '@/lib/utils/playlistUrlParser'
import { parseDurationString } from '@/utils/time'

import { fetch, bilibiliApiClient } from './bridge'
import {
	completeExternalPlaylist,
	loadPlaylist,
	loadPopular,
	imageUrl,
	loadCharts,
	loadChartTracks,
	searchPlaylists,
} from './playlists.mjs'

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
		external: !!song,
	}
}
const tracks = (items) =>
	(items || []).map((v) => track(v)).filter((t) => t.bvid)
export async function resolve(t) {
	if (!/^BV[a-zA-Z0-9]{10}$/.test(t.bvid)) throw Error('无效的 BV 号')
	if (Number.isSafeInteger(t.cid) && t.cid > 0) return t
	const info = await unwrap(bili.getVideoDetails(t)).catch(async (error) => {
		if (!/超时|fetch failed|请求失败 5/.test(error.message)) throw error
		return { pages: await unwrap(bili.getPageList(t)) }
	})
	const part = Number(t.part || 1)
	const page =
		info.pages?.find((p) => p.page === part) ??
		(part === 1 ? info.pages?.[0] : undefined)
	const cid = page?.cid || (part === 1 && info.cid)
	if (!cid) throw Error('所选分 P 已不存在，请重新选择')
	return { ...t, cid, duration: page?.duration || t.duration }
}
async function search(query, page = 1) {
	let q = query.trim()
	const short = q.match(/(?:^|\s|https?:\/\/)b23\.tv\/([\w-]+)/i)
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
	const urls = []
	for (const raw of [source.url, ...(source.backupUrls ?? [])]) {
		if (!URL.canParse(raw)) continue
		const url = new URL(raw)
		if (
			url.protocol === 'https:' &&
			!url.username &&
			!url.password &&
			/\.(bilivideo\.(com|cn)|bilibili\.com|hdslb\.com)$/i.test(url.hostname) &&
			!urls.includes(url.href)
		)
			urls.push(url.href)
	}
	if (!urls.length) throw Error('音频地址不可用')
	return {
		resolved,
		url: urls[0],
		urls,
		quality: source.quality,
		volume: source.volume,
	}
}
let searching
export const catalog = {
	async searchSkins(keyword, page) {
		const data = await unwrap(
			bili.searchGarbSkins({ keyword, page, pageSize: 10 }),
		)
		return {
			more: data.pn * data.ps < data.total,
			items: (data.list ?? [])
				.filter((item) => [0, 6].includes(item.part_id))
				.map((item) => {
					const p = item.properties ?? {}
					return {
						kind: item.part_id === 0 ? 'collection' : 'suit',
						name: item.name || '未命名装扮',
						itemId: item.item_id,
						actId: Number(p.dlc_act_id) || null,
						lotteryId: Number(p.dlc_lottery_id) || null,
						coverUri: p.image_cover || p.image_cover_long || p.fan_share_image,
					}
				}),
		}
	},
	async skinVariants(item) {
		const data = await unwrap(fetchGarbSkinAssetDeclaration(item))
		return data.skins
	},
	cancelSearch() {
		searching?.abort()
	},
	async musicSearch(q, source, page) {
		searching?.abort()
		searching = new AbortController()
		const data = await searchMusicPage(q, source, page, searching.signal)
		return {
			...data,
			songs: data.songs.map((song) =>
				song.video ? { ...song, video: track(song.video) } : song,
			),
		}
	},
	async liked(bvid) {
		return (await unwrap(bili.checkVideoIsThumbUp({ bvid }))) === 1
	},
	popular: (source) => loadPopular(fetch, source),
	popularTracks: (source, id, page) =>
		loadPlaylist(
			fetch,
			source,
			id,
			page,
			source === 'netease'
				? (playlistId, platform) =>
						unwrap(external.fetchExternalPlaylist(playlistId, platform))
				: undefined,
		),
	charts: (source) => loadCharts(fetch, source),
	chartTracks: (source, id, page) => loadChartTracks(fetch, source, id, page),
	playlistSearch: (source, query, page) =>
		searchPlaylists(fetch, source, query, page),
	async chartMatches(song) {
		const choices = await chartCandidates(song)
		return choices.map(({ video, score }) => ({
			track: track(video, song),
			author: video.author,
			score,
		}))
	},
	search,
	async account() {
		const user = await unwrap(bili.getNavInfo())
		return user.isLogin ? { mid: user.mid, name: user.uname } : null
	},
	async browse(kind, id, page = 1, sync = false) {
		const mid = Number(id)
		switch (kind) {
			case 'fav':
				return (await unwrap(bili.getFavoritePlaylists({ userMid: mid }))).map(
					(f) => ({ title: f.title, id: f.id, kind: 'folder', cover: f.cover }),
				)
			case 'folder': {
				const data = await unwrap(
					bili.getFavoriteListContents({ favoriteId: mid, pn: page }),
				)
				const items = tracks(data.medias)
				return sync ? { items, more: data.has_more } : items
			}
			case 'subs': {
				const data = await unwrap(
					bili.getCollectionsList({ mid, pageNumber: page }),
				)
				const items = data.list.map((f) => ({
					title: f.title,
					id: f.id,
					kind: f.attr === 22 ? 'folder' : 'season',
					cover: imageUrl(f.cover),
				}))
				return sync ? { items, more: data.hasMore } : items
			}
			case 'season': {
				if (sync)
					return tracks(
						(await unwrap(bili.getCollectionAllContents({ collectionId: mid })))
							.medias,
					)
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
			}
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
	async videoText(t) {
		const resolved = await resolve(t)
		const info = await unwrap(bili.getWebPlayerInfo(resolved))
		return {
			chapters: normalizeChapters(info.view_points, resolved.duration),
			subs: (info.subtitle?.subtitles || []).filter(
				(s) => s?.subtitle_url && s.lan,
			),
		}
	},
	async subtitle(url) {
		return unwrap(bili.getSubtitle({ url }))
	},
	async playlist(text) {
		const input = parseExternalPlaylistInfo(text)
		if (!input) throw Error('请粘贴带歌单 ID 的网易云或 QQ 音乐链接')
		const original = await unwrap(
			external.fetchExternalPlaylist(input.id, input.source),
		)
		const result = await completeExternalPlaylist(
			fetch,
			input.source,
			input.id,
			original,
		)
		if (!result.tracks.length) throw Error('歌单不可访问或没有歌曲')
		return result
	},
	async candidates(q, source) {
		const signal = AbortSignal.timeout(6000)
		const result = await Promise.allSettled(
			Object.entries(providers)
				.filter(([name]) => source === 'auto' || name === source)
				.map(([name, p]) =>
					unwrap(
						name === 'netease'
							? p.search({ keywords: q, limit: 10 }, signal)
							: p.search(q, 10, signal),
					),
				),
		)
		return result.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
	},
	async lyricItem({ source, remoteId }) {
		if (!Object.hasOwn(providers, source) || !/^[a-zA-Z0-9]+$/.test(remoteId))
			throw Error('无效歌词编号')
		const p = providers[source]
		return {
			...p.parseLyrics(
				await unwrap(p.getLyrics(remoteId, AbortSignal.timeout(5000))),
			),
			source,
		}
	},
}
