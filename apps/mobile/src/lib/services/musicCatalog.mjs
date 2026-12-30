import he from 'he'

const sites = {
	qq: 'https://y.qq.com/',
	kugou: 'https://www.kugou.com/',
	netease: 'https://music.163.com/',
}

const size = 100
const clean = (value) => he.decode(String(value ?? '')).trim()

export function imageUrl(value) {
	const url =
		value
			?.trim?.()
			.replace(/^(http:)?\/\//, 'https://')
			.replace('{size}', '400') || ''

	return url.startsWith('https://') ? url : ''
}

async function metadata(fetch, source, endpoint, params) {
	const query = new URLSearchParams(params).toString()
	const url = query ? endpoint + '?' + query : endpoint

	const response = await fetch(url, {
		headers: {
			Accept: 'application/json',
			Referer: sites[source],
			'User-Agent':
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
		},
		credentials: 'omit',
		// 总时限覆盖两次读取和重试间隔。
		signal: AbortSignal.timeout?.(22000),
	})

	if (!response.ok) throw Error('歌单请求失败 ' + response.status)

	return response.json()
}

function playlist(id, title, cover, author, count, views) {
	return {
		id: String(id),
		title: clean(title),
		cover: imageUrl(cover),
		author: clean(author),
		count: Number(count) || 0,
		views: Number(views) || 0,
	}
}

const validId = (id) =>
	/^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))

export async function loadPopular(fetch, source) {
	let items

	if (source === 'qq') {
		const r = await metadata(
			fetch,
			source,
			'https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg',
			{
				format: 'json',
				platform: 'yqq.json',
				inCharset: 'utf8',
				outCharset: 'utf-8',
				categoryId: 10000000,
				sortId: 5,
				sin: 0,
				ein: 29,
			},
		)

		items = r.data?.list
	} else if (source === 'kugou') {
		const read = async (endpoint, params) => {
			const r = await metadata(fetch, source, endpoint, params)
			const list = r.plist?.list
			const entries = list?.info ?? list

			if (!Array.isArray(entries) || !entries.length)
				throw Error('未取得酷狗歌单')

			return entries
		}

		const list = await read('https://m.kugou.com/plist/index', {
			json: true,
			page: 1,
		}).catch(() => read('https://m.kugou.com/plist/index&json=true', {}))

		items = list
	} else if (source === 'netease') {
		const r = await metadata(
			fetch,
			source,
			'https://music.163.com/api/playlist/list',
			{ cat: '全部', order: 'hot', limit: 30, offset: 0, total: true },
		)

		items = r.playlists
	} else throw Error('未知歌单平台')

	const result = normalizePlaylists(source, items)

	if (!result.length) throw Error('未取得热门歌单')

	return result.sort((a, b) => b.views - a.views)
}

function normalizePlaylists(source, entries) {
	const unique = new Map()

	for (const v of entries ?? []) {
		let item

		if (source === 'qq')
			item = playlist(
				v.dissid,
				v.dissname,
				v.imgurl,
				v.creator?.name,
				v.song_count ?? v.song_cnt ?? v.songnum,
				v.listennum,
			)
		else if (source === 'kugou')
			item = playlist(
				v.specialid,
				v.specialname,
				v.imgurl,
				v.nickname || v.username,
				v.songcount,
				v.playcount,
			)
		else
			item = playlist(
				v.id,
				v.name,
				v.coverImgUrl,
				v.creator?.nickname,
				v.trackCount,
				v.playCount,
			)

		if (validId(item.id) && item.title && !unique.has(item.id))
			unique.set(item.id, item)
	}

	return [...unique.values()]
}

export async function searchPlaylists(fetch, source, query, page = 1) {
	const limit = 12

	if (
		!query.trim() ||
		query.length > 200 ||
		!Number.isSafeInteger(page) ||
		page < 1
	)
		throw Error('无效歌单搜索')
	let entries, total

	if (source === 'qq') {
		const r = await metadata(
			fetch,
			source,
			'https://c.y.qq.com/soso/fcgi-bin/client_music_search_songlist',
			{
				query,
				page_no: page - 1,
				num_per_page: limit,
				format: 'json',
				platform: 'yqq.json',
				inCharset: 'utf8',
				outCharset: 'utf-8',
			},
		)

		entries = r.data?.list
		total = r.data?.sum ?? r.data?.display_num
	} else if (source === 'kugou') {
		const r = await metadata(
			fetch,
			source,
			'https://mobiles.kugou.com/api/v3/search/special',
			{ keyword: query, page, pagesize: limit },
		)

		if (r.status === 0) throw Error('酷狗搜索失败')
		entries = r.data?.info
		total = r.data?.total
	} else if (source === 'netease') {
		const r = await metadata(
			fetch,
			source,
			'https://music.163.com/api/search/get/web',
			{ s: query, type: 1000, limit, offset: (page - 1) * limit },
		)

		entries = r.result?.playlists
		total = r.result?.playlistCount
	} else throw Error('未知歌单平台')

	if (!Array.isArray(entries) && total !== 0) throw Error('未取得搜索结果')
	const items = normalizePlaylists(source, entries)

	return {
		items,
		more:
			!!entries?.length &&
			(total == null ? entries.length === limit : page * limit < total),
	}
}

async function qqChart(fetch, method, param) {
	const r = await metadata(
		fetch,
		'qq',
		'https://u.y.qq.com/cgi-bin/musicu.fcg',
		{
			data: JSON.stringify({
				comm: { ct: 24, cv: 0 },
				req: { module: 'musicToplist.ToplistInfoServer', method, param },
			}),
		},
	)

	return r.req?.data
}

// 目录和详情分开请求，保留平台的分组、顺序及榜期。
export async function loadCharts(fetch, source) {
	const charts = new Map()

	function add(id, title, cover, group, count, date) {
		const item = playlist(id, title, cover, group, count)

		if (validId(item.id) && item.title && !charts.has(item.id))
			charts.set(item.id, { ...item, date: clean(date).slice(0, 10) })
	}

	if (source === 'qq') {
		const data = await qqChart(fetch, 'GetAll', {})

		for (const group of data?.group ?? [])
			for (const v of group.toplist ?? [])
				add(
					v.topId,
					v.title,
					v.frontPicUrl || v.headPicUrl,
					group.groupName,
					v.totalNum,
					v.updateTime,
				)
	} else if (source === 'kugou') {
		const r = await metadata(fetch, source, 'https://m.kugou.com/rank/list', {
			json: true,
		})

		for (const v of r.rank?.list ?? []) {
			for (const row of [v, ...(v.children ?? [])])
				add(
					row.rankid,
					row.rankname,
					row.imgurl || row.img_cover,
					'',
					0,
					row.rank_id_publish_date,
				)
		}
	} else if (source === 'netease') {
		const r = await metadata(
			fetch,
			source,
			'https://music.163.com/api/toplist',
			{},
		)

		for (const v of r.list ?? [])
			add(
				v.id,
				v.name,
				v.coverImgUrl,
				'',
				v.trackCount,
				v.updateTime
					? new Date(Number(v.updateTime) + 28800000).toISOString()
					: '',
			)
	} else throw Error('未知榜单平台')

	if (!charts.size) throw Error('未取得榜单目录')

	return [...charts.values()]
}

export async function loadChartTracks(fetch, source, id, page = 1) {
	if (!validId(id) || !Number.isSafeInteger(page) || page < 1)
		throw Error('无效榜单')

	if (source === 'netease') return loadPlaylist(fetch, source, id, page)
	let tracks, total, date

	if (source === 'qq') {
		const body = await qqChart(fetch, 'GetDetail', {
			topid: Number(id),
			offset: (page - 1) * size,
			num: size,
		})

		total = body?.data?.totalNum
		date = body?.data?.updateTime
		// MV 榜只提供视频标题和歌手，不含常规曲目列表。
		tracks = body?.songInfoList?.length
			? body.songInfoList.map(qqSong)
			: body?.data?.song?.map((v) => ({
					id: v.vid || v.songId,
					title: v.title,
					artists: [v.singerName],
					coverUrl: v.cover,
				}))
	} else if (source === 'kugou') {
		const r = await metadata(
			fetch,
			source,
			'https://mobiles.kugou.com/api/v3/rank/song',
			{ rankid: id, page, pagesize: size, plat: 0, version: 9108 },
		)

		tracks = r.data?.info?.map(kugouSong)
		total = r.data?.total
		date = r.data?.info?.[0]?.rank_id_publish_date?.slice(0, 10)
	} else throw Error('未知榜单平台')

	if (!tracks?.length) throw Error('榜单暂无可用歌曲')

	return { ...trackPage(source, page, { tracks, total }), date }
}

function qqSong(v) {
	const mid = v.album?.mid || v.albummid

	return {
		id: v.mid || v.songmid,
		title: v.name || v.songname,
		artists: v.singer?.map((a) => a.name),
		album: v.album?.name || v.albumname,
		coverUrl: mid
			? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' + mid + '.jpg'
			: '',
		duration: v.interval * 1000,
	}
}

function kugouSong(v) {
	const [artist, ...rest] = (v.filename || '').split(' - ')

	return {
		id: v.hash || v.audio_id,
		title: v.songname || (rest.length ? rest.join(' - ') : v.filename),
		artists: v.authors?.length
			? v.authors.map((a) => a.author_name)
			: [v.singername || (rest.length ? artist : '')],
		album: v.album_name,
		coverUrl:
			v.album_sizable_cover ||
			v.album_img ||
			v.trans_param?.union_cover ||
			v.imgurl,
		duration: v.duration * 1000,
	}
}

function neteaseSong(v) {
	const album = v.al || v.album

	return {
		id: v.id,
		title: v.name,
		artists: (v.ar || v.artists)?.map((a) => a.name),
		album: album?.name,
		coverUrl: album?.picUrl,
		duration: v.dt ?? v.duration,
	}
}

async function readPage(fetch, source, id, page) {
	if (source === 'qq') {
		const data = {
			comm: { ct: 24, cv: 0 },
			req: {
				module: 'music.srfDissInfo.aiDissInfo',
				method: 'CgiGetDiss',
				param: {
					disstid: Number(id),
					dirid: 0,
					tag: 1,
					song_begin: (page - 1) * size,
					song_num: size,
				},
			},
		}

		const r = await metadata(
			fetch,
			source,
			'https://u.y.qq.com/cgi-bin/musicu.fcg',
			{ data: JSON.stringify(data) },
		)

		const body = r.req?.data

		return {
			tracks: body?.songlist?.map(qqSong),
			total: body?.total_song_num ?? body?.dirinfo?.songnum,
		}
	}

	if (source === 'kugou') {
		const r = await metadata(
			fetch,
			source,
			'https://mobiles.kugou.com/api/v3/special/song',
			{
				specialid: id,
				plat: 0,
				page,
				pagesize: size,
				version: 8352,
			},
		)

		return { tracks: r.data?.info?.map(kugouSong), total: r.data?.total }
	}

	// 网易云有时只附带前十首的元数据，按原始 ID 顺序分批取回其余歌曲。
	let ids = neteaseIds.get(id)

	if (page === 1 || !ids) {
		const r = await metadata(
			fetch,
			source,
			'https://music.163.com/api/v6/playlist/detail',
			{ id, n: 1000, s: 0 },
		)

		const body = r.result || r.playlist
		const tracks = body?.tracks ?? []
		ids = body?.trackIds?.map((t) => t.id).filter(validId)

		if (!ids?.length || tracks.length >= ids.length)
			return {
				tracks: tracks.map(neteaseSong),
				total: body?.trackCount,
				complete: true,
			}

		if (neteaseIds.size >= 12) neteaseIds.delete(neteaseIds.keys().next().value)
		neteaseIds.set(id, ids)
	}

	const batch = ids.slice((page - 1) * size, page * size)

	if (!batch.length) throw Error('无效歌单页码')

	const detail = await metadata(
		fetch,
		source,
		'https://music.163.com/api/song/detail/',
		{ ids: JSON.stringify(batch) },
	)

	const index = new Map(detail.songs?.map((v) => [String(v.id), v]))

	return {
		tracks: batch
			.map((key) => index.get(String(key)))
			.filter(Boolean)
			.map(neteaseSong),
		total: ids.length,
	}
}

const neteaseIds = new Map()

// 只接收平台和数字歌单 ID，地址由主进程构造，不读取播放链接。
export async function loadPlaylist(
	fetch,
	source,
	id,
	page = 1,
	importPlaylist,
) {
	if (
		!Object.keys(sites).includes(source) ||
		!validId(id) ||
		!Number.isSafeInteger(page) ||
		page < 1
	)
		throw Error('无效歌单')
	let result

	try {
		result = await readPage(fetch, source, id, page)

		if (!result.tracks?.length) throw Error('歌单暂无可用歌曲')
	} catch (error) {
		if (page !== 1) throw error

		if (source === 'qq' && !importPlaylist) {
			// 保留平台曲目 ID，避免同名且时长相同的版本被错误合并。
			const backup = await metadata(
				fetch,
				source,
				'https://c.y.qq.com/v8/fcg-bin/fcg_v8_playlist_cp.fcg',
				{ id, format: 'json', newsong: 1, platform: 'jqspaframe.json' },
			)

			const list = backup.data?.cdlist?.[0]

			if (!list?.songlist?.length) throw error
			result = {
				tracks: list.songlist.map(qqSong),
				total: list.songnum,
				complete: true,
			}
		} else if (source === 'kugou') {
			const backup = await metadata(
				fetch,
				source,
				'https://m.kugou.com/plist/list/' + id,
				{ json: true, page: 1 },
			)

			const list = backup.list?.list

			if (!list?.info?.length) throw error
			result = {
				tracks: list.info.map(kugouSong),
				total: list.total,
				complete: true,
			}
		} else {
			if (!importPlaylist) throw error
			const backup = await importPlaylist(id, source)
			result = {
				tracks: backup.tracks,
				total: backup.playlist.trackCount,
				complete: true,
			}
		}
	}

	return trackPage(source, page, result)
}

function trackPage(source, page, result) {
	const platform = source === 'qq' ? 'qqmusic' : source
	const items = []

	for (const track of result.tracks) {
		const title = clean(track.title)

		if (!title) continue
		const artists = (track.artists ?? []).map(clean).filter(Boolean)
		const duration = Number(track.duration) || 0
		items.push({
			key:
				platform +
				':' +
				(track.id || JSON.stringify([title, artists, duration])),
			source: platform,
			title,
			artists,
			album: clean(track.album),
			coverUrl: imageUrl(track.coverUrl),
			duration,
		})
	}

	if (!items.length) throw Error('歌单暂无可用歌曲')
	const total = Number(result.total) || 0

	const more =
		!result.complete &&
		(total ? page * size < total : result.tracks.length === size)

	return { items, total, more }
}

// 外链详情可能只返回首批曲目。补全时仅分页获取元数据，保留原接口提供的歌单信息。
export async function completeExternalPlaylist(fetch, source, id, original) {
	if (
		original.tracks.length &&
		original.tracks.length >= original.playlist.trackCount
	)
		return original
	const tracks = []
	const pages = new Set()

	try {
		for (let page = 1; ; page++) {
			const result = await loadPlaylist(fetch, source, id, page)
			const signature = JSON.stringify(result.items.map((item) => item.key))

			if (pages.has(signature)) break
			pages.add(signature)
			tracks.push(...result.items)

			if (!result.more || tracks.length >= original.playlist.trackCount) break
		}
	} catch (error) {
		if (!original.tracks.length) throw error
	}

	return tracks.length > original.tracks.length
		? { ...original, tracks }
		: original
}
