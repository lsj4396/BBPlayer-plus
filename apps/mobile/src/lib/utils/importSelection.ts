import type { GenericTrack } from '@/types/external_playlist'

// 用歌曲信息标识外链曲目，不依赖尚未匹配的 BV 号。
export function externalSongKey(song: GenericTrack) {
	return (
		'external::' +
		JSON.stringify([song.title, song.artists, song.album, song.duration])
	)
}

export function importSelection(
	tracks: GenericTrack[],
	excluded: ReadonlySet<number>,
) {
	const seen = new Set<string>()

	return tracks.filter((song, index) => {
		if (excluded.has(index) || !song.title.trim()) return false

		const key = externalSongKey(song)

		if (seen.has(key)) return false
		seen.add(key)

		return true
	})
}

export function externalPlayUri(song: GenericTrack) {
	const params = [
		'song=' + encodeURIComponent(song.title),
		...song.artists.map((artist) => 'artist=' + encodeURIComponent(artist)),
		'seconds=' + Math.round(song.duration / 1000),
		'album=' + encodeURIComponent(song.album),
	]

	return 'orpheus://bilibili?' + params.join('&')
}
