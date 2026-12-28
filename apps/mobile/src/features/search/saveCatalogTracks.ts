import { playlistKeys } from '@/hooks/queries/db/playlist'
import { queryClient } from '@/lib/config/queryClient'
import db from '@/lib/db/db'
import { artistService } from '@/lib/services/artistService'
import { playlistService } from '@/lib/services/playlistService'
import { trackService } from '@/lib/services/trackService'
import { isLikedPlaylist } from '@/lib/utils/likedPlaylist'
import type { BilibiliTrack } from '@/types/core/media'
import { storage } from '@/utils/mmkv'
import { returnOrThrowAsync } from '@/utils/neverthrow-utils'

export type ImportTarget = 'liked' | 'new' | number

export async function saveCatalogTracks(
	target: ImportTarget,
	name: string,
	items: { track: BilibiliTrack; artist: string }[],
) {
	const count = await db.transaction(async (tx) => {
		const lists = playlistService.withDB(tx)
		const all = await returnOrThrowAsync(lists.getAllPlaylists())

		const list =
			target === 'liked'
				? all.find(isLikedPlaylist)
				: all.find((p) => p.id === target)

		if (
			target === 'new' &&
			all.some((p) => p.type === 'local' && p.title === name)
		)
			throw Error('歌单已存在，请选择已有歌单')

		if (!list && target !== 'new' && target !== 'liked')
			throw Error('目标歌单已不存在')

		if (list && (list.type !== 'local' || list.shareId))
			throw Error('请选择本机个人歌单')

		const playlist =
			list ??
			(await returnOrThrowAsync(
				lists.createPlaylist({
					title: target === 'liked' ? '我喜欢' : name,
					type: 'local',
				}),
			))

		const artists = artistService.withDB(tx)
		const tracks = trackService.withDB(tx)
		let added = 0

		// 本地歌单按 sort_key 倒序显示。倒序分块写入，保持榜单顺序并限制 SQL 参数数量。
		const ordered = items.map((item) => item.track).toReversed()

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
