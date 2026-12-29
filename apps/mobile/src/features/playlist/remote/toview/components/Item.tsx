import { Icon as ExpoIcon } from '@expo/ui'
import { memo } from 'react'
import { Pressable } from 'react-native'
import { StyleSheet } from 'react-native'
import { Icon, useTheme } from 'react-native-paper'

import { MenuView } from '@/components/common/FunctionalMenu'
import QuickActions from '@/components/common/QuickActions'
import SongRow from '@/components/common/SongRow'
import type { ExtraData } from '@/features/playlist/remote/components/RemoteTrackList'
import { useMenuActions } from '@/hooks/ui/useMenuActions'
import type { BilibiliTrack } from '@/types/core/media'
import type { ListRenderItemInfoWithExtraData } from '@/types/legendlist'
import * as Haptics from '@/utils/haptics'

import ProgressRing from './ProgressRing'

export interface TrackMenuItem {
	title: string
	leadingIcon?: ReturnType<typeof ExpoIcon.select>
	onPress: () => void
}

export const TrackMenuItemDividerToken: TrackMenuItem = {
	title: 'divider',
	leadingIcon: undefined,
	onPress: () => void 0,
}

export interface TrackNecessaryData {
	cover?: string
	artistCover?: string
	title: string
	duration: number
	id: number
	artistName?: string
	uniqueKey: string
}

interface TrackListItemProps {
	actionTrack?: import('@/types/core/media').Track
	index: number
	onTrackPress: () => void
	menuItems: TrackMenuItem[]
	showCoverImage?: boolean
	data: TrackNecessaryData & { progress: number }
	disabled?: boolean
	toggleSelected: (id: number) => void
	isSelected: boolean
	selectMode: boolean
	enterSelectMode: (id: number) => void
}

/**
 * 可复用的播放列表项目组件。
 */
export const ToViewTrackListItem = memo(function ToViewTrackListItem({
	index,
	actionTrack,
	onTrackPress,
	menuItems,
	showCoverImage = true,
	data,
	disabled = false,
	toggleSelected,
	isSelected,
	selectMode,
	enterSelectMode,
}: TrackListItemProps) {
	const { colors } = useTheme()

	const menuActions = useMenuActions(
		menuItems.map(({ leadingIcon, ...menuItem }) => ({
			...menuItem,
			image: leadingIcon,
		})),
	)

	return (
		<SongRow
			index={index}
			trackKey={data.uniqueKey}
			title={data.title}
			showCover={showCoverImage}
			selectMode={selectMode}
			selected={isSelected}
			duration={data.duration}
			artist={data.artistName}
			cover={data.cover}
			testID='toview-item'
			disabled={disabled}
			onPress={() => {
				if (selectMode) {
					toggleSelected(data.id)

					return
				}

				onTrackPress()
			}}
			onLongPress={() => {
				if (selectMode) return
				enterSelectMode(data.id)
			}}
		>
			<ProgressRing
				progressInSeconds={data.progress}
				durationInSeconds={data.duration}
			/>

			{!disabled && !selectMode && actionTrack && (
				<QuickActions track={actionTrack} />
			)}
			{!disabled && !selectMode && (
				<MenuView {...menuActions}>
					<Pressable
						android_ripple={{}}
						style={styles.menuButton}
					>
						<Icon
							source='dots-vertical'
							size={20}
							color={colors.primary}
						/>
					</Pressable>
				</MenuView>
			)}
		</SongRow>
	)
})

const styles = StyleSheet.create({
	menuButton: {
		borderRadius: 99999,
		padding: 10,
	},
})

const renderToViewItem = ({
	item,
	index,
	extraData,
}: ListRenderItemInfoWithExtraData<
	BilibiliTrack & { progress: number },
	ExtraData
>) => {
	if (!extraData) throw new Error('Extradata 不存在')
	const { playTrack, trackMenuItems, selection, showItemCover } = extraData

	return (
		<ToViewTrackListItem
			actionTrack={item}
			index={index}
			onTrackPress={() => playTrack(item)}
			menuItems={trackMenuItems(item)}
			showCoverImage={showItemCover ?? true}
			data={{
				cover: item.coverUrl ?? undefined,
				title: item.title,
				duration: item.duration,
				id: item.id,
				artistName: item.artist?.name,
				uniqueKey: item.uniqueKey,
				progress: item.progress,
			}}
			toggleSelected={() => {
				void Haptics.performHaptics(Haptics.AndroidHaptics.Clock_Tick)
				selection.toggle(item.id)
			}}
			isSelected={selection.selected.has(item.id)}
			selectMode={selection.active}
			enterSelectMode={() => {
				void Haptics.performHaptics(Haptics.AndroidHaptics.Long_Press)
				selection.enter(item.id)
			}}
		/>
	)
}

export default renderToViewItem
