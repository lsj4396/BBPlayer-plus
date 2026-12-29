import { Icon as ExpoIcon } from '@expo/ui'
import { memo } from 'react'
import { Pressable } from 'react-native'
import { StyleSheet } from 'react-native'
import { Icon, Text, useTheme } from 'react-native-paper'

import { MenuView } from '@/components/common/FunctionalMenu'
import QuickActions from '@/components/common/QuickActions'
import SongRow from '@/components/common/SongRow'
import { useMenuActions } from '@/hooks/ui/useMenuActions'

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
	titleHtml?: string
}

interface TrackListItemProps {
	actionTrack?: import('@/types/core/media').Track
	index: number
	onTrackPress: () => void
	menuItems: TrackMenuItem[]
	showCoverImage?: boolean
	data: TrackNecessaryData
	disabled?: boolean
	toggleSelected: (id: number) => void
	isSelected: boolean
	selectMode: boolean
	enterSelectMode: (id: number) => void
}

const HighlightedText = ({
	text,
	...props
}: Omit<React.ComponentProps<typeof Text>, 'children'> & { text: string }) => {
	const { colors } = useTheme()
	const parts = text.split(/(<em[^>]*>.*?<\/em>)/g)

	return (
		<Text {...props}>
			{parts.map((part, index) => {
				const match = /<em[^>]*>(.*?)<\/em>/.exec(part)

				if (match) {
					return (
						<Text
							// oxlint-disable-next-line react/no-array-index-key
							key={index}
							style={{ fontWeight: 'bold', color: colors.primary }}
						>
							{match[1]}
						</Text>
					)
				}

				// oxlint-disable-next-line react/no-array-index-key
				return <Text key={index}>{part}</Text>
			})}
		</Text>
	)
}

/**
 * 可复用的播放列表项目组件。
 */
export const TrackListItem = memo(function TrackListItem({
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
		menuItems.map(({ leadingIcon, ...item }) => ({
			...item,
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
			titleContent={
				data.titleHtml ? (
					<HighlightedText
						text={data.titleHtml}
						variant='bodySmall'
						numberOfLines={2}
					/>
				) : undefined
			}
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
			testID={`track-item-${data.id}`}
		>
			{!disabled && !selectMode && actionTrack && (
				<QuickActions track={actionTrack} />
			)}
			{!disabled && !selectMode && menuItems.length > 0 && (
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
