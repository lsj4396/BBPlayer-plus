import { useRouter } from 'expo-router'
import { memo } from 'react'
import { StyleSheet, View } from 'react-native'
import { Touchable } from 'react-native-gesture-handler'
import { Icon, Text } from 'react-native-paper'

import CoverWithPlaceHolder from '@/components/common/CoverWithPlaceHolder'
import { useGlass } from '@/components/common/Glass'
import { useLibraryGrid } from '@/features/library/shared/useLibraryGrid'
import { LIST_ITEM_COVER_SIZE } from '@/theme/dimensions'
import type { BilibiliPlaylist } from '@/types/apis/bilibili'

const FavoriteFolderListItem = memo(({ item }: { item: BilibiliPlaylist }) => {
	const { isGrid, coverSize } = useLibraryGrid()
	const router = useRouter()
	const glass = useGlass()

	return (
		<View>
			<Touchable
				androidRipple={{}}
				onPress={() => {
					router.navigate({
						pathname: '/playlist/remote/favorite/[id]',
						params: { id: String(item.id) },
					})
				}}
				style={[
					styles.rectButton,
					glass.row,
					isGrid && { marginHorizontal: 6, marginVertical: 6, padding: 7 },
				]}
				testID={`favorite-folder-${item.id}`}
			>
				<View>
					<View
						style={[
							styles.itemContainer,
							isGrid && {
								flexDirection: 'column',
								alignItems: 'flex-start',
								gap: 12,
							},
						]}
					>
						<CoverWithPlaceHolder
							id={item.id}
							cover={undefined}
							title={item.title}
							size={isGrid ? coverSize : LIST_ITEM_COVER_SIZE}
						/>
						<View
							style={[
								styles.textContainer,
								isGrid && { marginLeft: 0, width: '100%' },
							]}
						>
							<Text
								variant='titleMedium'
								numberOfLines={isGrid ? 2 : 1}
							>
								{item.title}
							</Text>
							<Text variant='bodySmall'>{item.media_count}&thinsp;首歌曲</Text>
						</View>
						{!isGrid && (
							<Icon
								source='arrow-right'
								size={24}
							/>
						)}
					</View>
				</View>
			</Touchable>
		</View>
	)
})

const styles = StyleSheet.create({
	rectButton: {
		paddingVertical: 8,
		overflow: 'hidden',
	},
	itemContainer: {
		flexDirection: 'row',
		alignItems: 'center',
		padding: 8,
	},
	textContainer: {
		marginLeft: 12,
		flex: 1,
	},
})

FavoriteFolderListItem.displayName = 'FavoriteFolderListItem'

export default FavoriteFolderListItem
