// 只统一输入格式，保留括号、标点及版本标记，禁止子串和相似度匹配。
const normalized = (value) =>
	value?.normalize
		? value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
		: ''

export function sameTitle(a, b) {
	const title = normalized(a)

	return Boolean(title) && title === normalized(b)
}

export function matchingSongs(track, candidates) {
	const artist = normalized(track.artist)

	const artistMatch = (song) =>
		artist && normalized(song.artist) === artist ? 1 : 0

	const difference = (song) =>
		track.duration > 0 && song.duration > 0
			? Math.abs(track.duration - song.duration)
			: Infinity

	return candidates
		.filter((song) => sameTitle(track.title, song?.title))
		.sort(
			(a, b) =>
				artistMatch(b) - artistMatch(a) || difference(a) - difference(b),
		)
}

// 旧版联网搜索的缓存没有候选曲名，不能直接复用。无来源的本地编辑稿仍归用户所有。
export function cachedLyrics(track, data) {
	if (!data?.lrc) return

	if (!data.source || sameTitle(track.title, data.matchedTitle)) return data
}

export function usableLines(data, parse) {
	try {
		if (!data?.lrc?.trim()) return
		const rows = parse(data)

		if (
			rows.some((row) => Number.isFinite(row.startTime) && row.content?.trim())
		)
			return rows
	} catch {
		// 单个来源格式损坏时继续尝试其他同名候选。
	}
}

export async function exactLyrics(track, candidates, load, parse, active) {
	const seen = new Set()

	for (const song of matchingSongs(track, candidates)) {
		if (!active()) return
		const id = song.source + ':' + song.remoteId

		if (seen.has(id)) continue
		seen.add(id)

		try {
			const data = await load(song)
			const rows = usableLines(data, parse)

			if (rows) return { data: { ...data, matchedTitle: song.title }, rows }
		} catch {
			// 某个版本不可用时继续查同名版本，绝不放宽标题约束。
		}
	}
}
