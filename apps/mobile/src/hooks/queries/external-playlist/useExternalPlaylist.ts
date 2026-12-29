import { transport } from '@/features/search/catalogQueries'
import { useTracedQuery } from '@/hooks/utils/useTracedQuery'
import { externalPlaylistService } from '@/lib/services/externalPlaylistService'
import { completeExternalPlaylist } from '@/lib/services/musicCatalog.mjs'

export const useExternalPlaylist = (
	playlistId: string,
	source: 'netease' | 'qq',
) => {
	return useTracedQuery({
		span: { name: 'external_playlist.get' },
		queryKey: ['external-playlist', source, playlistId],
		queryFn: async ({ signal }) => {
			if (!playlistId) return null

			const result = await externalPlaylistService.fetchExternalPlaylist(
				playlistId,
				source,
			)

			if (result.isErr()) {
				throw result.error
			}

			return completeExternalPlaylist(
				transport(signal),
				source,
				playlistId,
				result.value,
			)
		},
		enabled: !!playlistId,
	})
}
