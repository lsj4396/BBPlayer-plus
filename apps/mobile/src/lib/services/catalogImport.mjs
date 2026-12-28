// 双端用相同的分页、筛选和匹配规则。全部准备好后才允许写入目标歌单。
export async function prepareCatalogImport({
	readPage,
	query,
	match,
	active,
	progress,
}) {
	const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
	const keys = new Set()
	const songs = []
	let date

	for (let page = 1; ; page++) {
		if (!active()) return
		progress('正在读取第 ' + page + ' 页')
		const result = await readPage(page)

		if (!active()) return

		if (date && result.date && result.date !== date)
			throw Error('榜期已变化，请刷新后重试')
		date ||= result.date
		const before = keys.size

		for (const song of result.items) {
			if (keys.has(song.key)) continue
			keys.add(song.key)

			const text = [song.title, ...song.artists, song.album]
				.join(' ')
				.toLowerCase()

			if (terms.every((term) => text.includes(term)))
				songs.push({ ...song, rank: keys.size })
		}

		if (!result.more || keys.size === before) break
	}

	const tracks = []
	const seen = new Set()

	for (const [i, song] of songs.entries()) {
		if (!active()) return
		progress('正在匹配 ' + (i + 1) + ' / ' + songs.length)
		let candidate

		try {
			candidate = await match(song)
		} catch {
			// 单首搜索失败不阻断后续匹配。
			continue
		}

		if (!candidate?.bvid || seen.has(candidate.bvid)) continue
		seen.add(candidate.bvid)
		tracks.push(candidate.value)
	}

	if (active()) return { tracks, total: songs.length }
}
