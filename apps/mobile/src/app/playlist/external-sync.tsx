import { LegendList } from '@legendapp/list/react-native'
import { useQueryClient } from '@tanstack/react-query'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
	Appbar,
	Checkbox,
	Text,
	TouchableRipple,
	useTheme,
} from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import Button from '@/components/common/Button'
import CoverWithPlaceHolder from '@/components/common/CoverWithPlaceHolder'
import { GlassBackdrop, useGlass } from '@/components/common/Glass'
import { PlaylistPageSkeleton } from '@/features/playlist/skeletons/PlaylistSkeleton'
import { playlistKeys } from '@/hooks/queries/db/playlist'
import { trackKeys } from '@/hooks/queries/db/track'
import { useExternalPlaylist } from '@/hooks/queries/external-playlist/useExternalPlaylist'
import { useScreenTransitionReady } from '@/hooks/router/useScreenTransitionReady'
import { useDoubleTapScrollToTop } from '@/hooks/ui/useDoubleTapScrollToTop'
import { saveExternalSongs } from '@/lib/facades/saveExternalSongs'
import { importSelection } from '@/lib/utils/importSelection'
import toast from '@/utils/toast'

export default function ExternalPlaylistSyncPage() {
	const { id, source } = useLocalSearchParams<{
		id: string
		source: 'netease' | 'qq'
	}>()

	return (
		<SongPicker
			key={source + ':' + id}
			id={id}
			source={source}
		/>
	)
}

function SongPicker({ id, source }: { id: string; source: 'netease' | 'qq' }) {
	const ready = useScreenTransitionReady()
	const { colors } = useTheme()
	const glass = useGlass()
	const insets = useSafeAreaInsets()
	const router = useRouter()
	const client = useQueryClient()
	const { listRef, handleDoubleTap } = useDoubleTapScrollToTop()
	const { data: latest, isLoading, refetch } = useExternalPlaylist(id, source)
	// 选曲后锁定当前快照，防止后台刷新让勾选位置对应到其他歌曲。
	const [snapshot, setSnapshot] = useState<typeof latest>()
	const data = snapshot ?? latest
	const [excluded, setExcluded] = useState(new Set<number>())
	const [saving, setSaving] = useState(false)
	const busy = useRef(false)

	const selected = useMemo(
		() => importSelection(data?.tracks ?? [], excluded),
		[data, excluded],
	)

	if ((isLoading && !data) || !ready)
		return <PlaylistPageSkeleton animate={ready} />

	const save = async (target: 'liked' | 'new') => {
		if (!data || !selected.length || busy.current) return
		busy.current = true
		setSaving(true)

		try {
			const { playlistId, added } = await saveExternalSongs(
				data.playlist,
				selected,
				target,
			)

			await Promise.all([
				client.invalidateQueries({ queryKey: playlistKeys.all }),
				client.invalidateQueries({ queryKey: trackKeys.all }),
			])
			toast.success(
				'已导入 ' + added + ' 首，跳过 ' + (selected.length - added) + ' 首',
			)
			router.replace(`/playlist/local/${playlistId}`)
		} catch {
			busy.current = false
			setSaving(false)
			toast.error('导入失败，请重试')
		}
	}

	const toggle = (index: number) => {
		setSnapshot(data)
		setExcluded((previous) => {
			const next = new Set(previous)

			if (next.has(index)) next.delete(index)
			else next.add(index)

			return next
		})
	}

	return (
		<View style={{ flex: 1, backgroundColor: colors.background }}>
			<GlassBackdrop />
			<Appbar.Header>
				<Appbar.BackAction
					disabled={saving}
					onPress={router.back}
				/>
				<Appbar.Content
					title='导入外部歌单'
					onPress={handleDoubleTap}
				/>
			</Appbar.Header>
			{!data ? (
				<View style={styles.empty}>
					<Text>读取歌单失败，请检查链接或网络</Text>
					<Button onPress={() => void refetch()}>重试</Button>
				</View>
			) : (
				<>
					<View style={[glass.panel, styles.summary]}>
						<Text
							numberOfLines={1}
							variant='titleMedium'
						>
							{data.playlist.title}
						</Text>
						<Text
							style={{ color: colors.onSurfaceVariant }}
							variant='bodySmall'
						>
							只保存歌曲信息，播放时匹配音源。重复歌曲将合并。
							{data.tracks.length < data.playlist.trackCount
								? `平台仅返回 ${data.tracks.length}/${data.playlist.trackCount} 首。`
								: null}
						</Text>
						<View style={styles.row}>
							<Text style={styles.grow}>
								已选 {data.tracks.length - excluded.size} / {data.tracks.length}
							</Text>
							<Button
								disabled={saving || !data.tracks.length}
								testID='external-toggle-all'
								onPress={() => {
									setSnapshot(data)
									setExcluded(
										excluded.size
											? new Set()
											: new Set(data.tracks.map((_, i) => i)),
									)
								}}
							>
								{excluded.size ? '全选' : '清空选择'}
							</Button>
						</View>
					</View>
					<LegendList
						ref={listRef}
						data={data.tracks}
						extraData={{ excluded, saving }}
						recycleItems
						keyExtractor={(_, index) => String(index)}
						ListEmptyComponent={
							<Text style={styles.empty}>没有可导入的歌曲</Text>
						}
						renderItem={({ item, index }) => {
							const checked = !excluded.has(index)

							return (
								<TouchableRipple
									testID={`external-select-${index}`}
									disabled={saving}
									accessibilityRole='checkbox'
									accessibilityState={{ checked }}
									accessibilityLabel={item.title}
									onPress={() => toggle(index)}
									style={[glass.row, styles.item]}
								>
									<View
										style={styles.row}
										pointerEvents='none'
									>
										<Checkbox.Android
											status={checked ? 'checked' : 'unchecked'}
										/>
										<CoverWithPlaceHolder
											id={String(index)}
											title={item.title}
											cover={item.coverUrl}
											size={44}
										/>
										<View style={styles.grow}>
											<Text
												variant='titleMedium'
												numberOfLines={1}
											>
												{item.title}
											</Text>
											<Text
												variant='bodySmall'
												style={{ color: colors.onSurfaceVariant }}
												numberOfLines={1}
											>
												{[item.artists.join(' / '), item.album]
													.filter(Boolean)
													.join(' · ')}
											</Text>
										</View>
									</View>
								</TouchableRipple>
							)
						}}
					/>
					<View
						style={[
							styles.row,
							{ padding: 16, paddingBottom: insets.bottom + 12 },
						]}
					>
						<Button
							testID='external-sync-liked'
							mode='outlined'
							style={styles.grow}
							disabled={saving || !selected.length}
							onPress={() => void save('liked')}
						>
							导入我喜欢
						</Button>
						<Button
							testID='external-sync-save'
							mode='contained'
							loading={saving}
							disabled={saving || !selected.length}
							style={styles.grow}
							onPress={() => void save('new')}
						>
							新建歌单并导入
						</Button>
					</View>
				</>
			)}
		</View>
	)
}

const styles = StyleSheet.create({
	grow: { flex: 1 },
	empty: { padding: 24, alignItems: 'center' },
	summary: { margin: 16, paddingHorizontal: 14, paddingTop: 12, gap: 6 },
	row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
	item: { marginHorizontal: 16, padding: 10, overflow: 'hidden' },
})
