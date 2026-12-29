import { memo } from 'react'
import { Text, useTheme } from 'react-native-paper'

import QuickActions, { playFromList } from '@/components/common/QuickActions'
import SongRow from '@/components/common/SongRow'
import { isPlayableTrack } from '@/lib/utils/isPlayableTrack'
import type { Track } from '@/types/core/media'
import { resolveTrackCover } from '@/utils/imageUrl'

interface HistoryListItemProps {
	item: {
		track: Track
		playCount: number
	}
	tracks: readonly { track: Track }[]
	index: number
}

export const HistoryListItem = memo(function HistoryListItem({
	item,
	tracks,
	index,
}: HistoryListItemProps) {
	const { colors } = useTheme()

	const { track, playCount } = item

	return (
		<SongRow
			testID='history-item'
			disabled={!isPlayableTrack(track)}
			index={index}
			trackKey={track.uniqueKey}
			title={track.title}
			artist={track.artist?.name}
			duration={track.duration}
			cover={resolveTrackCover(track.uniqueKey, track.coverUrl)}
			onPress={() =>
				void playFromList(
					tracks.map((r) => r.track),
					track,
				)
			}
		>
			<QuickActions track={track} />
			{playCount > 0 && (
				<Text
					variant='bodySmall'
					style={{ color: colors.primary, marginHorizontal: 6 }}
				>
					{playCount} 次
				</Text>
			)}
		</SongRow>
	)
})
