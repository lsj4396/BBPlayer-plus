import { useRouter, useLocalSearchParams } from 'expo-router'
import { useCallback, useMemo } from 'react'
import { FlatList, StyleSheet, View } from 'react-native'
import { Appbar, Text, useTheme } from 'react-native-paper'

import { playFromList } from '@/components/common/QuickActions'
import PlaylistDetailLayout from '@/components/layout/PlaylistDetailLayout'
import { HistoryListItem } from '@/features/history/HistoryListItem'
import { PlaylistError } from '@/features/playlist/local/components/PlaylistError'
import { PlaylistHeader } from '@/features/playlist/remote/components/PlaylistHeader'
import { TrackListItem } from '@/features/playlist/remote/components/PlaylistItem'
import { usePlaylistMenu } from '@/features/playlist/remote/hooks/usePlaylistMenu'
import { useTrackSelection } from '@/features/playlist/remote/hooks/useTrackSelection'
import { PlaylistPageSkeleton } from '@/features/playlist/skeletons/PlaylistSkeleton'
import {
	useMostPlayedTracks,
	useRecentTracks,
} from '@/hooks/queries/playHistory'
import { useScreenTransitionReady } from '@/hooks/router/useScreenTransitionReady'
import { usePlaylistBackgroundColor } from '@/hooks/ui/usePlaylistBackgroundColor'
import { isPlayableTrack } from '@/lib/utils/isPlayableTrack'
import type { BilibiliTrack } from '@/types/core/media'
import { addToQueue } from '@/utils/player'
import toast from '@/utils/toast'

export default function RecentlyPlayedPage() {
	const { order } = useLocalSearchParams<{ order?: string }>()

	return order === 'recent' ? <RecentList /> : <FrequentList />
}

function RecentList() {
	const router = useRouter()
	const { colors } = useTheme()
	const { data, isPending, isError, refetch, isRefetching } = useRecentTracks()

	return (
		<View style={{ flex: 1, backgroundColor: colors.background }}>
			<Appbar.Header>
				<Appbar.BackAction onPress={() => router.back()} />
				<Appbar.Content title='最近播放' />
				<Appbar.Action
					icon='playlist-play'
					accessibilityLabel='播放全部'
					disabled={!data?.some((row) => isPlayableTrack(row.track))}
					onPress={() => {
						if (data?.length)
							void addToQueue({
								tracks: data.map((row) => row.track).filter(isPlayableTrack),
								playNow: true,
								clearQueue: true,
								playNext: false,
							})
					}}
				/>
			</Appbar.Header>
			{isPending ? (
				<PlaylistPageSkeleton animate />
			) : (
				<FlatList
					data={data ?? []}
					refreshing={isRefetching}
					onRefresh={() => void refetch()}
					contentContainerStyle={{ paddingBottom: 100 }}
					keyExtractor={(row) => row.track.uniqueKey}
					renderItem={({ item, index }) => (
						<HistoryListItem
							item={item}
							tracks={data ?? []}
							index={index}
						/>
					)}
					ListEmptyComponent={
						<Text style={{ textAlign: 'center', padding: 24 }}>
							{isError ? '读取失败，请下拉重试' : '暂无播放记录'}
						</Text>
					}
				/>
			)}
		</View>
	)
}

function FrequentList() {
	const isListReady = useScreenTransitionReady()
	const router = useRouter()
	const theme = useTheme()
	const { colors } = theme

	const {
		backgroundColor,
		primaryButtonColor,
		primaryButtonTextColor,
		secondaryButtonContainerColor,
		secondaryButtonIconColor,
	} = usePlaylistBackgroundColor(null, theme.dark, colors.background)

	const { selected, selectMode, toggle, enterSelectMode } = useTrackSelection()

	const selection = useMemo(
		() => ({
			active: selectMode,
			selected,
			toggle,
			enter: enterSelectMode,
		}),
		[selectMode, selected, toggle, enterSelectMode],
	)

	const { data: tracksData, isPending, isError } = useMostPlayedTracks(14, 10)

	const tracks = useMemo(() => {
		if (!tracksData) return []

		return tracksData.map((item) => item.track)
	}, [tracksData])

	const playTrack = useCallback(
		async (track: BilibiliTrack, playNext: boolean) => {
			await addToQueue({
				tracks: [track],
				playNow: false,
				clearQueue: false,
				playNext: playNext,
			})
		},
		[],
	)

	const handlePlayAll = useCallback(async () => {
		if (!tracksData) {
			toast.error('没有可播放的歌曲')

			return
		}

		const playlistTracks = tracks.filter(isPlayableTrack)

		if (!playlistTracks.length) return toast.error('没有可播放的歌曲')

		await addToQueue({
			tracks: playlistTracks,
			playNow: true,
			clearQueue: true,
			playNext: false,
		})
	}, [tracksData, tracks])

	const trackMenuItems = usePlaylistMenu(playTrack)

	if (isPending || !isListReady) {
		return <PlaylistPageSkeleton animate={isListReady} />
	}

	if (isError) {
		return <PlaylistError text='加载失败' />
	}

	const isEmpty = !tracksData || tracksData.length === 0

	return (
		<View style={[styles.container, { backgroundColor }]}>
			<Appbar.Header
				elevated
				style={{ backgroundColor: 'transparent' }}
			>
				<Appbar.BackAction onPress={() => router.back()} />
				<Appbar.Content title='最近常听' />
			</Appbar.Header>

			<PlaylistDetailLayout
				header={
					<PlaylistHeader
						title='最近常听'
						subtitles='最近14天最常播放的歌曲'
						description={undefined}
						mainButtonIcon='play'
						mainButtonText='播放全部'
						id='recently-played'
						onClickMainButton={handlePlayAll}
						primaryButtonColor={primaryButtonColor}
						primaryButtonTextColor={primaryButtonTextColor}
						secondaryButtonContainerColor={secondaryButtonContainerColor}
						secondaryButtonIconColor={secondaryButtonIconColor}
					/>
				}
			>
				{(listHeader) =>
					isEmpty ? (
						<View style={styles.empty}>
							{listHeader}
							<View style={styles.emptyContainer}>
								<Text variant='bodyLarge'>暂无播放记录</Text>
							</View>
						</View>
					) : (
						<FlatList
							data={tracks}
							ListHeaderComponent={listHeader ?? undefined}
							keyExtractor={(track) => track.uniqueKey}
							contentContainerStyle={{ paddingBottom: 100 }}
							extraData={selection}
							renderItem={({ item, index }) => (
								<TrackListItem
									index={index}
									actionTrack={item}
									data={{
										id: item.id,
										uniqueKey: item.uniqueKey,
										title: item.title,
										cover: item.coverUrl ?? undefined,
										artistName: item.artist?.name,
										duration: item.duration,
									}}
									menuItems={
										item.source === 'bilibili' && isPlayableTrack(item)
											? trackMenuItems(item)
											: []
									}
									disabled={!isPlayableTrack(item)}
									onTrackPress={() => void playFromList(tracks, item)}
									isSelected={selected.has(item.id)}
									selectMode={selectMode}
									toggleSelected={toggle}
									enterSelectMode={enterSelectMode}
								/>
							)}
						/>
					)
				}
			</PlaylistDetailLayout>
		</View>
	)
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
	},
	empty: {
		flex: 1,
	},
	emptyContainer: {
		flex: 1,
		alignItems: 'center',
		justifyContent: 'center',
		padding: 16,
	},
})
