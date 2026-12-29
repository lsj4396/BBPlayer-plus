import db from '@/lib/db/db'
import * as schema from '@/lib/db/schema'
import { resolveImportTarget } from '@/lib/facades/playlistImport'
import { playlistService } from '@/lib/services/playlistService'
import { externalSongKey, externalPlayUri } from '@/lib/utils/importSelection'
import type { GenericPlaylist, GenericTrack } from '@/types/external_playlist'
import { returnOrThrowAsync } from '@/utils/neverthrow-utils'

// 外链条目复用本地曲目的 URI 字段，Orpheus 在实际播放时才解析音源。
export async function saveExternalSongs(
	playlist: GenericPlaylist,
	songs: GenericTrack[],
	target: 'liked' | 'new',
) {
	if (!songs.length) throw Error('请先选择歌曲')

	return db.transaction(async (tx) => {
		const lists = playlistService.withDB(tx)

		let added = 0

		const list =
			target === 'liked'
				? await resolveImportTarget(lists, 'liked', '')
				: await returnOrThrowAsync(
						lists.createPlaylist({
							type: 'local',
							title:
								playlist.title.trim() === '我喜欢'
									? '我喜欢（导入）'
									: playlist.title,
							description: playlist.description,
							coverUrl: playlist.coverUrl,
						}),
					)

		// 本地歌单按 sort_key 倒序展示，分块写入以限制 SQL 参数数量。
		const ordered = [
			...new Map(songs.map((song) => [externalSongKey(song), song])).values(),
		].toReversed()

		for (let offset = 0; offset < ordered.length; offset += 100) {
			const chunk = ordered.slice(offset, offset + 100)

			const names = [
				...new Set(chunk.map((song) => song.artists.join(' / ') || '未知歌手')),
			]

			await tx
				.insert(schema.artists)
				.values(names.map((name) => ({ name, source: 'local' as const })))
				.onConflictDoNothing()

			const artists = await tx.query.artists.findMany({
				where: { source: 'local', name: { in: names } },
				columns: { id: true, name: true },
			})

			const ids = new Map(artists.map((a) => [a.name, a.id]))

			const rows = chunk.map((song) => ({
				source: 'local' as const,
				uniqueKey: externalSongKey(song),
				title: song.title,
				coverUrl: song.coverUrl,
				duration: Math.round(song.duration / 1000),
				artistId: ids.get(song.artists.join(' / ') || '未知歌手'),
			}))

			await tx.insert(schema.tracks).values(rows).onConflictDoNothing()

			const tracks = await tx.query.tracks.findMany({
				where: { uniqueKey: { in: rows.map((r) => r.uniqueKey) } },
				columns: { id: true, uniqueKey: true },
			})

			const byKey = new Map(tracks.map((t) => [t.uniqueKey, t.id]))

			const metadata = chunk.map((song) => {
				const trackId = byKey.get(externalSongKey(song))

				if (!trackId) throw Error('未找到导入曲目')

				return { trackId, localPath: externalPlayUri(song) }
			})

			await tx
				.insert(schema.localMetadata)
				.values(metadata)
				.onConflictDoNothing()

			const inserted = await returnOrThrowAsync(
				lists.addManyTracksToLocalPlaylist(
					list.id,
					metadata.map((m) => m.trackId),
				),
			)

			added += inserted.length
		}

		return { playlistId: list.id, added }
	})
}
