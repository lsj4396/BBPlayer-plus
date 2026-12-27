import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Text, useTheme } from 'react-native-paper'

import { LocalPlaylistScreen } from '@/app/playlist/local/[id]'
import Button from '@/components/common/Button'
import { DataFetchingError } from '@/features/library/shared/DataFetchingError'
import { LikedCover } from '@/features/playlist/local/components/LikedCover'
import { PlaylistPageSkeleton } from '@/features/playlist/skeletons/PlaylistSkeleton'
import { usePlaylistLists } from '@/hooks/queries/db/playlist'
import { isLikedPlaylist } from '@/lib/utils/likedPlaylist'

export default function LikedPage() {
	const { data, isPending, isError, refetch } = usePlaylistLists()
	const { colors } = useTheme()
	const router = useRouter()

	if (isPending) return <PlaylistPageSkeleton />

	if (isError)
		return (
			<DataFetchingError
				text='加载收藏失败'
				onRetry={() => void refetch()}
			/>
		)

	const playlist = data.find(isLikedPlaylist)

	if (playlist?.itemCount) {
		return (
			<LocalPlaylistScreen
				key={playlist.id}
				id={String(playlist.id)}
				likedTab
			/>
		)
	}

	return (
		<View
			style={styles.empty}
			testID='liked-empty'
		>
			<LikedCover size={100} />
			<Text variant='headlineSmall'>我喜欢</Text>
			<Text style={{ color: colors.onSurfaceVariant, textAlign: 'center' }}>
				点击歌曲旁的爱心，就能在这里找到它
			</Text>
			<Button
				mode='contained'
				icon='magnify'
				onPress={() => router.navigate('/')}
			>
				去搜索歌曲
			</Button>
		</View>
	)
}

const styles = StyleSheet.create({
	empty: {
		flex: 1,
		alignItems: 'center',
		justifyContent: 'center',
		gap: 16,
		paddingHorizontal: 24,
		paddingBottom: 64,
	},
})
