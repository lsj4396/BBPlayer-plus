import { Icon } from '@expo/ui'
import { LegendList } from '@legendapp/list/react-native'
import { useRouter } from 'expo-router'
import { memo, useCallback, useDeferredValue, useMemo, useState } from 'react'
import { RefreshControl, StyleSheet, View } from 'react-native'
import {
	Icon as PaperIcon,
	Searchbar,
	Text,
	TouchableRipple,
	useTheme,
} from 'react-native-paper'

import { MenuView } from '@/components/common/FunctionalMenu'
import IconButton from '@/components/common/IconButton'
import { DataFetchingError } from '@/features/library/shared/DataFetchingError'
import { useLibraryGrid } from '@/features/library/shared/useLibraryGrid'
import { LocalPlaylistListSkeleton } from '@/features/library/skeletons/LibraryTabSkeleton'
import { LikedCover } from '@/features/playlist/local/components/LikedCover'
import useCurrentTrack from '@/hooks/player/useCurrentTrack'
import {
	usePlaylistLists,
	useSearchPlaylists,
} from '@/hooks/queries/db/playlist'
import useAppStore from '@/hooks/stores/useAppStore'
import { useModalStore } from '@/hooks/stores/useModalStore'
import { useMenuActions } from '@/hooks/ui/useMenuActions'
import { isLikedPlaylist } from '@/lib/utils/likedPlaylist'
import type { Playlist } from '@/types/core/media'

import LocalPlaylistItem from './LocalPlaylistItem'

const IMPORT_PLAYLIST_ICON = Icon.select({
	ios: 'link',
	android: import('@expo/material-symbols/link.xml'),
})

const SUBSCRIBE_PLAYLIST_ICON = Icon.select({
	ios: 'person.2',
	android: import('@expo/material-symbols/group.xml'),
})

const MERGE_PLAYLIST_ICON = Icon.select({
	ios: 'arrow.merge',
	android: import('@expo/material-symbols/merge.xml'),
})

const renderPlaylistItem = ({
	item,
}: {
	item: Playlist & { isToView?: boolean }
}) => <LocalPlaylistItem item={item} />

const LocalPlaylistListComponent = memo(() => {
	const router = useRouter()
	const { colors } = useTheme()
	const { columns } = useLibraryGrid()
	const haveTrack = useCurrentTrack()
	const [refreshing, setRefreshing] = useState(false)
	const [searchQuery, setSearchQuery] = useState('')
	const deferredSearchQuery = useDeferredValue(searchQuery)
	const openModal = useModalStore((state) => state.open)
	const hasBilibiliCookie = useAppStore((state) => state.hasBilibiliCookie)

	const {
		data: allPlaylists,
		isPending: playlistsIsPending,
		isRefetching: playlistsIsRefetching,
		refetch,
		isError: playlistsIsError,
	} = usePlaylistLists()

	const { data: searchResults } = useSearchPlaylists(deferredSearchQuery, true)
	const liked = allPlaylists?.find(isLikedPlaylist)
	const likedId = liked?.id

	const playlists = useMemo(
		() => allPlaylists?.filter((item) => item.id !== likedId) ?? [],
		[allPlaylists, likedId],
	)

	const finalPlaylists = useMemo(() => {
		if (deferredSearchQuery.trim()) {
			return searchResults?.filter((item) => item.id !== likedId) ?? []
		}

		if (!hasBilibiliCookie()) return playlists

		return [
			{
				id: 1145141919810,
				title: '稍后再看',
				author: null,
				description: null,
				coverUrl: null,
				itemCount: 0,
				type: 'favorite',
				remoteSyncId: null,
				lastSyncedAt: null,
				createdAt: new Date(),
				updatedAt: new Date(),
				isToView: true,
			},
			...playlists,
		] as (Playlist & { isToView?: boolean })[]
	}, [
		hasBilibiliCookie,
		playlists,
		deferredSearchQuery,
		searchResults,
		likedId,
	])

	const keyExtractor = useCallback((item: Playlist) => item.id.toString(), [])

	const onRefresh = async () => {
		setRefreshing(true)
		await refetch()
		setRefreshing(false)
	}

	const menuActions = useMenuActions([
		{
			title: '导入外部歌单',
			image: IMPORT_PLAYLIST_ICON,
			onPress: () => openModal('InputExternalPlaylistInfo', undefined),
		},
		{
			title: '订阅共享歌单',
			image: SUBSCRIBE_PLAYLIST_ICON,
			onPress: () => openModal('SubscribeToSharedPlaylist', undefined),
		},
		{
			title: '动态合并歌单',
			image: MERGE_PLAYLIST_ICON,
			onPress: () => openModal('MergePlaylists', undefined),
		},
	])

	if (playlistsIsPending) {
		return <LocalPlaylistListSkeleton />
	}

	if (playlistsIsError) {
		return (
			<DataFetchingError
				text='加载失败'
				onRetry={() => onRefresh()}
			/>
		)
	}

	return (
		<View style={styles.container}>
			<View style={styles.shortcuts}>
				<TouchableRipple
					testID='library-liked'
					accessibilityRole='button'
					accessibilityLabel={`我喜欢，${liked?.itemCount ?? 0} 首歌曲`}
					onPress={() => router.push('/liked')}
					style={[
						styles.shortcut,
						{ backgroundColor: colors.elevation.level1 },
					]}
				>
					<View style={styles.shortcutContent}>
						<LikedCover size={40} />
						<View style={styles.shortcutLabel}>
							<Text
								variant='titleSmall'
								numberOfLines={1}
							>
								我喜欢
							</Text>
							<Text
								variant='bodySmall'
								numberOfLines={1}
								style={{ color: colors.onSurfaceVariant }}
							>
								{liked?.itemCount ?? 0} 首歌曲
							</Text>
						</View>
					</View>
				</TouchableRipple>
				<TouchableRipple
					testID='library-create-playlist'
					accessibilityRole='button'
					accessibilityLabel='新建歌单'
					onPress={() =>
						openModal('CreatePlaylist', { redirectToNewPlaylist: true })
					}
					style={[
						styles.shortcut,
						{ backgroundColor: colors.elevation.level1 },
					]}
				>
					<View style={styles.shortcutContent}>
						<View
							style={[
								styles.addIcon,
								{ backgroundColor: colors.primaryContainer },
							]}
						>
							<PaperIcon
								source='plus'
								size={24}
								color={colors.onPrimaryContainer}
							/>
						</View>
						<Text
							variant='titleSmall'
							style={styles.shortcutLabel}
						>
							新建歌单
						</Text>
					</View>
				</TouchableRipple>
			</View>
			<View style={styles.headerContainer}>
				<Text
					variant='titleMedium'
					style={styles.headerTitle}
				>
					播放列表
				</Text>
				<View style={styles.headerActionsContainer}>
					<Text variant='bodyMedium'>{playlists.length}&thinsp;个播放列表</Text>
					<MenuView {...menuActions}>
						<IconButton
							icon='dots-horizontal'
							testID='library-playlist-menu'
							accessibilityLabel='更多歌单操作'
							size={20}
						/>
					</MenuView>
				</View>
			</View>
			<Searchbar
				placeholder='搜索播放列表'
				testID='library-playlist-search'
				onChangeText={setSearchQuery}
				value={searchQuery}
				mode='bar'
				style={styles.searchbar}
				inputStyle={styles.searchInput}
			/>
			<View
				style={{
					flex: 1,
					opacity: searchQuery !== deferredSearchQuery ? 0.5 : 1,
				}}
			>
				<LegendList
					numColumns={columns}
					contentContainerStyle={{ paddingBottom: haveTrack ? 90 : 10 }}
					showsVerticalScrollIndicator={false}
					data={finalPlaylists ?? []}
					renderItem={renderPlaylistItem}
					recycleItems
					refreshControl={
						<RefreshControl
							refreshing={refreshing || playlistsIsRefetching}
							onRefresh={onRefresh}
							colors={[colors.primary]}
							progressViewOffset={50}
						/>
					}
					keyExtractor={keyExtractor}
					ListEmptyComponent={
						<Text
							testID='library-playlist-empty'
							style={styles.emptyList}
						>
							{deferredSearchQuery.trim()
								? '未找到匹配的歌单'
								: '还没有其他歌单'}
						</Text>
					}
				/>
			</View>
		</View>
	)
})

const styles = StyleSheet.create({
	container: {
		flex: 1,
		marginHorizontal: 16,
	},
	shortcuts: { flexDirection: 'row', gap: 12, marginTop: 8, marginBottom: 6 },
	shortcut: { flex: 1, borderRadius: 16, overflow: 'hidden' },
	shortcutContent: {
		flex: 1,
		flexDirection: 'row',
		alignItems: 'center',
		gap: 10,
		padding: 12,
		minHeight: 68,
	},
	shortcutLabel: { flex: 1 },
	addIcon: {
		width: 40,
		height: 40,
		borderRadius: 7,
		alignItems: 'center',
		justifyContent: 'center',
	},
	headerContainer: {
		minHeight: 48,
		marginBottom: 4,
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'space-between',
		flexWrap: 'wrap',
		columnGap: 8,
	},
	headerTitle: {
		fontWeight: 'bold',
	},
	headerActionsContainer: {
		flexDirection: 'row',
		alignItems: 'center',
	},
	searchInput: {
		alignSelf: 'center',
	},
	searchbar: {
		borderRadius: 9999,
		textAlign: 'center',
		height: 45,
		marginBottom: 20,
		marginTop: 0,
	},

	emptyList: {
		textAlign: 'center',
	},
})

LocalPlaylistListComponent.displayName = 'LocalPlaylistListComponent'

export default LocalPlaylistListComponent
