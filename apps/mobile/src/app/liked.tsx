import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Appbar, Text, useTheme } from 'react-native-paper'

import { LocalPlaylistScreen } from '@/app/playlist/local/[id]'
import Button from '@/components/common/Button'
import { DataFetchingError } from '@/features/library/shared/DataFetchingError'
import { LikedCover } from '@/features/playlist/local/components/LikedCover'
import { PlaylistPageSkeleton } from '@/features/playlist/skeletons/PlaylistSkeleton'
import { usePlaylistLists } from '@/hooks/queries/db/playlist'
import { useScreenTransitionReady } from '@/hooks/router/useScreenTransitionReady'
import { isLikedPlaylist } from '@/lib/utils/likedPlaylist'

export default function LikedPage() {
	const isListReady = useScreenTransitionReady()
	const { data, isPending, isError, refetch } = usePlaylistLists()
	const { colors } = useTheme()
	const router = useRouter()

	if (isPending) return <PlaylistPageSkeleton />

	const playlist = data?.find(isLikedPlaylist)

	if (playlist?.itemCount) {
		return (
			<LocalPlaylistScreen
				key={playlist.id}
				id={String(playlist.id)}
				isListReady={isListReady}
			/>
		)
	}

	return (
		<>
			<Appbar.Header>
				<Appbar.BackAction
					onPress={() =>
						router.canGoBack() ? router.back() : router.replace('/library/0')
					}
				/>
				<Appbar.Content title='我喜欢' />
			</Appbar.Header>
			{isError ? (
				<DataFetchingError
					text='加载收藏失败'
					onRetry={() => void refetch()}
				/>
			) : (
				<View
					style={styles.empty}
					testID='liked-empty'
				>
					<LikedCover size={100} />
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
			)}
		</>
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
