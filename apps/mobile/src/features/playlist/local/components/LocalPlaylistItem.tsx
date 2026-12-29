import { DownloadState } from '@bbplayer/orpheus'
import { Icon as ExpoIcon } from '@expo/ui'
import { memo, useCallback } from 'react'
import { Pressable } from 'react-native'
import { Easing, StyleSheet, View } from 'react-native'
import { usePanGesture, GestureDetector } from 'react-native-gesture-handler'
import { Icon, useTheme } from 'react-native-paper'
import TextTicker from 'react-native-text-ticker'

import QuickActions from '@/components/common/QuickActions'
import SongRow from '@/components/common/SongRow'
import type { Playlist, Track } from '@/types/core/media'
import { resolveTrackCover } from '@/utils/imageUrl'
import { storage } from '@/utils/mmkv'

export interface TrackMenuItem {
	title: string
	leadingIcon: ReturnType<typeof ExpoIcon.select>
	onPress: () => void
	danger?: boolean
	isHighFreq?: boolean
	/** 用于 e2e 与 Sentry 点击追踪的固定标识 */
	testID?: string
}

interface TrackListItemProps {
	index: number
	onTrackPress: () => void
	onMenuPress?: () => void
	/**
	 * 拖拽把手上的 RNGH 合成手势回调。
	 *
	 * `onDragStart(absoluteY)` — 长按阈値到达时触发
	 * `onDragUpdate(absoluteY)` — 手指移动时持续触发
	 * `onDragEnd()` — 手指抬起或手势取消时触发
	 */
	onDragStart?: (absoluteY: number) => void
	onDragUpdate?: (absoluteY: number) => void
	onDragEnd?: () => void
	showCoverImage?: boolean
	data: Track
	disabled?: boolean
	playlist: Playlist
	toggleSelected: (id: number) => void
	isSelected: boolean
	selectMode: boolean
	isSearching?: boolean
	enterSelectMode: (id: number) => void
	isReadOnly?: boolean
	downloadState?: DownloadState
}

/**
 * 可复用的播放列表项目组件。
 */
export const TrackListItem = memo(function TrackListItem({
	index,
	onTrackPress,
	onMenuPress,
	onDragStart,
	onDragUpdate,
	onDragEnd,
	showCoverImage = true,
	data,
	disabled = false,
	playlist,
	toggleSelected,
	isSelected,
	selectMode,
	isSearching = false,
	enterSelectMode,
	isReadOnly,
	downloadState,
}: TrackListItemProps) {
	const theme = useTheme()

	const dragPan = usePanGesture({
		activateAfterLongPress: 200,
		runOnJS: true,
		onActivate: (e) => onDragStart?.(e.absoluteY),
		onUpdate: (e) => onDragUpdate?.(e.absoluteY),
		onFinalize: () => onDragEnd?.(),
	})

	const renderDownloadStatus = useCallback(() => {
		if (!downloadState) return null
		let iconConfig

		switch (downloadState) {
			case DownloadState.COMPLETED:
				iconConfig = {
					source: 'check-circle-outline',
					color: theme.colors.primary,
				}
				break
			case DownloadState.FAILED:
				iconConfig = {
					source: 'alert-circle-outline',
					color: theme.colors.error,
				}
				break
			default:
				iconConfig = {
					source: 'help-circle-outline',
					color: theme.colors.onSurfaceVariant,
				}
		}

		return (
			<View style={styles.downloadStatusContainer}>
				<Icon
					source={iconConfig.source}
					size={12}
					color={iconConfig.color}
				/>
			</View>
		)
	}, [
		downloadState,
		theme.colors.error,
		theme.colors.onSurfaceVariant,
		theme.colors.primary,
	])

	return (
		<SongRow
			index={index}
			trackKey={data.uniqueKey}
			title={data.title}
			showCover={showCoverImage}
			selectMode={selectMode}
			selected={isSelected}
			duration={data.duration}
			artist={
				storage.getString(`songArtist:${data.uniqueKey}`) || data.artist?.name
			}
			cover={
				downloadState === DownloadState.COMPLETED
					? resolveTrackCover(data.uniqueKey, data.coverUrl)
					: data.coverUrl
			}
			status={renderDownloadStatus()}
			extra={
				!selectMode &&
				data.source === 'bilibili' &&
				data.bilibiliMetadata.mainTrackTitle &&
				data.bilibiliMetadata.mainTrackTitle !== data.title &&
				playlist.type !== 'multi_page' && (
					<TextTicker
						style={{ ...theme.fonts.bodySmall }}
						loop
						animationType='scroll'
						duration={130 * data.bilibiliMetadata.mainTrackTitle.length}
						easing={(value) => Easing.linear(value)}
					>
						{data.bilibiliMetadata.mainTrackTitle}
					</TextTicker>
				)
			}
			disabled={disabled}
			testID={`track-item-${index}`}
			onPress={() => {
				if (selectMode) {
					if (!isReadOnly) toggleSelected(data.id)

					return
				}

				onTrackPress()
			}}
			onLongPress={() => {
				if (selectMode || isReadOnly) return
				enterSelectMode(data.id)
			}}
		>
			{!selectMode && !disabled && <QuickActions track={data} />}
			{!disabled && (
				<View>
					{selectMode ? (
						// 没有传入拖拽回调（如排序视图、只读共享歌单）时不显示拖拽手柄
						onDragStart && playlist.type === 'local' && !isSearching ? (
							<GestureDetector gesture={dragPan}>
								<View style={styles.menuButton}>
									<Icon
										source='drag-vertical'
										size={20}
										color={theme.colors.onSurfaceVariant}
									/>
								</View>
							</GestureDetector>
						) : null
					) : (
						<Pressable
							testID='track-item-menu'
							android_ripple={{}}
							style={styles.menuButton}
							disabled={!onMenuPress}
							onPress={() => onMenuPress?.()}
						>
							<Icon
								source='dots-vertical'
								size={20}
								color={theme.colors.primary}
							/>
						</Pressable>
					)}
				</View>
			)}
		</SongRow>
	)
})

const styles = StyleSheet.create({
	menuButton: {
		borderRadius: 99999,
		padding: 10,
	},
	downloadStatusContainer: {
		paddingLeft: 4,
	},
})
