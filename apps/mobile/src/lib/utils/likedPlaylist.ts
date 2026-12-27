import type { Playlist } from '@/types/core/media'

export function isLikedPlaylist(
	playlist: Pick<Playlist, 'title' | 'type' | 'shareRole'>,
) {
	return (
		playlist.title === '我喜欢' &&
		playlist.type === 'local' &&
		playlist.shareRole !== 'subscriber'
	)
}
