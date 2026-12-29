import { playlistKeys } from '@/hooks/queries/db/playlist'
import { queryClient } from '@/lib/config/queryClient'
import db from '@/lib/db/db'
import {
	resolveImportTarget,
	type ImportTarget,
} from '@/lib/facades/playlistImport'
import { artistService } from '@/lib/services/artistService'
import { playlistService } from '@/lib/services/playlistService'
import { trackService } from '@/lib/services/trackService'
import type { BilibiliTrack } from '@/types/core/media'
import { storage } from '@/utils/mmkv'
import { returnOrThrowAsync } from '@/utils/neverthrow-utils'

export async function saveCatalogTracks(
	target: ImportTarget,
	name: string,
	items: { track: BilibiliTrack; artist: string }[],
) {
	const count = await db.transaction(async (tx) => {
		const lists = playlistService.withDB(tx)
		const playlist = await resolveImportTarget(lists, target, name)
		const artists = artistService.withDB(tx)
		const tracks = trackService.withDB(tx)
		let added = 0

		// 本地歌单按 sort_key 倒序显示。倒序分块写入，保持榜单顺序并限制 SQL 参数数量。
		const ordered = [
			...new Map(items.map(({ track }) => [track.uniqueKey, track])).values(),
		].toReversed()

		for (let offset = 0; offset < ordered.length; offset += 100) {
			const chunk = ordered.slice(offset, offset + 100)

			const byMid = await returnOrThrowAsync(
				artists.findOrCreateManyRemoteArtists(
					chunk.map((t) => {
						if (!t.artist?.remoteId) throw Error('曲目缺少作者')

						return t.artist
					}),
				),
			)

			const byKey = await returnOrThrowAsync(
				tracks.findOrCreateManyTracks(
					chunk.map((t) => ({
						...t,
						artistId: byMid.get(t.artist?.remoteId ?? '')?.id,
					})),
					'bilibili',
				),
			)

			const ids = chunk.map((t) => {
				const id = byKey.get(t.uniqueKey)

				if (!id) throw Error('曲目保存失败')

				return id
			})

			const inserted = await returnOrThrowAsync(
				lists.addManyTracksToLocalPlaylist(playlist.id, ids),
			)

			added += inserted.length
		}

		return added
	})

	for (const { track, artist } of items) {
		const key = `songArtist:${track.uniqueKey}` as const

		if (artist && !storage.getString(key)) storage.set(key, artist)
	}

	await queryClient.invalidateQueries({ queryKey: playlistKeys.all })

	return count
}
