import { playlistKeys } from '@/hooks/queries/db/playlist'
import { queryClient } from '@/lib/config/queryClient'
import db from '@/lib/db/db'
import {
	playlistService,
	type PlaylistService,
} from '@/lib/services/playlistService'
import { isLikedPlaylist } from '@/lib/utils/likedPlaylist'
import { returnOrThrowAsync } from '@/utils/neverthrow-utils'

export type ImportTarget = 'liked' | 'new' | number

export async function resolveImportTarget(
	lists: PlaylistService,
	target: ImportTarget,
	name: string,
) {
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

	return (
		list ??
		(await returnOrThrowAsync(
			lists.createPlaylist({
				title: target === 'liked' ? '我喜欢' : name,
				type: 'local',
			}),
		))
	)
}

// 复用已入库的 ID，保留外链 URI、分 P 和本地文件信息。
export async function copyPlaylistTracks(
	target: ImportTarget,
	name: string,
	trackIds: number[],
) {
	if (!trackIds.length) throw Error('请先选择歌曲')

	const count = await db.transaction(async (tx) => {
		const lists = playlistService.withDB(tx)
		const playlist = await resolveImportTarget(lists, target, name)
		const ordered = [...new Set(trackIds)].toReversed()
		let added = 0

		for (let offset = 0; offset < ordered.length; offset += 100) {
			const rows = await returnOrThrowAsync(
				lists.addManyTracksToLocalPlaylist(
					playlist.id,
					ordered.slice(offset, offset + 100),
				),
			)

			added += rows.length
		}

		return added
	})

	await queryClient.invalidateQueries({ queryKey: playlistKeys.all })

	return count
}
