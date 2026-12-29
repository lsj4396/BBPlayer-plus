import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useTheme } from 'react-native-paper'

import useIsCurrentTrack from '@/hooks/player/useIsCurrentTrack'
import { LIST_ITEM_COVER_SIZE } from '@/theme/dimensions'
import { formatDurationToHHMMSS } from '@/utils/time'

import CoverWithPlaceHolder from './CoverWithPlaceHolder'
import { useGlass } from './Glass'
import UniversalCheckbox from './UniversalCheckbox'
import { VariantPlainText } from './VariantPlainText'

interface SongRowProps {
	index: number
	trackKey?: string
	title: string
	cover?: string | null
	showCover?: boolean
	artist?: string | null
	duration?: number | null
	titleContent?: ReactNode
	status?: ReactNode
	extra?: ReactNode
	children?: ReactNode
	onPress: () => void
	onLongPress?: () => void
	disabled?: boolean
	selected?: boolean
	selectMode?: boolean
	testID?: string
	label?: string
	compact?: boolean
}

export default function SongRow({
	index,
	trackKey,
	title,
	cover,
	showCover = true,
	artist,
	duration,
	titleContent,
	status,
	extra,
	children,
	onPress,
	onLongPress,
	disabled,
	selected,
	selectMode,
	testID,
	label,
	compact,
}: SongRowProps) {
	const { colors, dark } = useTheme()
	const glass = useGlass()
	const current = useIsCurrentTrack(trackKey ?? '')
	const highlighted = selectMode ? selected : current

	const detail = [artist, duration ? formatDurationToHHMMSS(duration) : null]
		.filter(Boolean)
		.join(' • ')

	return (
		<Pressable
			testID={testID}
			accessibilityLabel={label}
			accessibilityRole={selectMode ? 'checkbox' : 'button'}
			accessibilityState={selectMode ? { checked: !!selected } : undefined}
			android_ripple={{}}
			disabled={disabled}
			onPress={onPress}
			onLongPress={onLongPress}
			delayLongPress={500}
			style={[
				glass.row,
				styles.rectButton,
				compact && { flex: 1 },
				disabled && { opacity: 0.4 },
				highlighted && {
					backgroundColor: dark
						? 'rgba(255, 255, 255, 0.12)'
						: 'rgba(0, 0, 0, 0.12)',
				},
			]}
		>
			<View
				style={[
					styles.itemContainer,
					compact && { flex: 1, paddingVertical: 0 },
				]}
			>
				<View
					style={styles.indexContainer}
					pointerEvents='none'
				>
					{selectMode ? (
						<UniversalCheckbox status={selected ? 'checked' : 'unchecked'} />
					) : (
						<VariantPlainText
							variant='bodyMedium'
							style={{ color: colors.onSurfaceVariant }}
						>
							{String(index + 1)}
						</VariantPlainText>
					)}
				</View>
				{showCover && (
					<CoverWithPlaceHolder
						id={trackKey ?? title}
						cover={cover}
						title={title}
						size={LIST_ITEM_COVER_SIZE}
					/>
				)}
				<View style={styles.titleContainer}>
					{titleContent ?? (
						<VariantPlainText
							variant='bodySmall'
							numberOfLines={selectMode || compact ? 1 : 2}
						>
							{title}
						</VariantPlainText>
					)}
					<View style={styles.detailsContainer}>
						<VariantPlainText
							variant='bodySmall'
							numberOfLines={1}
							style={{ flexShrink: 1 }}
						>
							{detail}
						</VariantPlainText>
						{status}
					</View>
					{extra}
				</View>
				{children}
			</View>
		</Pressable>
	)
}

const styles = StyleSheet.create({
	rectButton: {
		marginHorizontal: 8,
		marginVertical: 3,
		overflow: 'hidden',
	},
	itemContainer: {
		flexDirection: 'row',
		alignItems: 'center',
		paddingHorizontal: 2,
		paddingVertical: 6,
	},
	indexContainer: {
		width: 32,
		marginRight: 8,
		alignItems: 'center',
		justifyContent: 'center',
	},

	titleContainer: {
		marginLeft: 12,
		flex: 1,
		marginRight: 4,
	},
	detailsContainer: {
		flexDirection: 'row',
		alignItems: 'center',
		marginTop: 2,
	},
})
