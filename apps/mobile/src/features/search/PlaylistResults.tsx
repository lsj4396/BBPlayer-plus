import { useState } from 'react'
import { FlatList, Pressable, StyleSheet, View } from 'react-native'
import {
	ActivityIndicator,
	Button,
	Icon,
	Text,
	useTheme,
} from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import useCurrentTrack from '@/hooks/player/useCurrentTrack'
import { useTracedQuery } from '@/hooks/utils/useTracedQuery'
import {
	searchPlaylists,
	type Provider,
	type Collection,
} from '@/lib/services/musicCatalog.mjs'
import { formatChartCount } from '@/lib/utils/musicRank'

import { platformFor, platforms, transport } from './catalogQueries'
import { Cover, useBrowse } from './Discovery'

export function Pager({
	page,
	more,
	onChange,
}: {
	page: number
	more: boolean
	onChange: (value: number) => void
}) {
	const { colors } = useTheme()
	const insets = useSafeAreaInsets()
	const track = useCurrentTrack()

	if (page === 1 && !more) return null

	return (
		<View
			style={[
				styles.pager,
				{
					borderTopColor: colors.outlineVariant,
					paddingBottom: insets.bottom + (track ? 78 : 4),
				},
			]}
		>
			<Button
				compact
				testID='search-prev-page'
				disabled={page === 1}
				onPress={() => onChange(page - 1)}
			>
				上一页
			</Button>
			<Text variant='labelLarge'>第 {page} 页</Text>
			<Button
				compact
				testID='search-next-page'
				disabled={!more}
				onPress={() => onChange(page + 1)}
			>
				下一页
			</Button>
		</View>
	)
}

function useResults(source: Provider, query: string, page: number) {
	return useTracedQuery({
		queryKey: ['discovery', 'search', source, query, page],
		span: { name: 'playlist.search' },
		retry: false,
		staleTime: 120000,
		queryFn: ({ signal }) =>
			searchPlaylists(transport(signal), source, query, page),
	})
}

export function PlaylistResults({ query }: { query: string }) {
	const [page, setPage] = useState(1)
	const { colors, dark } = useTheme()
	const browse = useBrowse()

	const results = [
		useResults('qq', query, page),
		useResults('kugou', query, page),
		useResults('netease', query, page),
	]

	const rows: { item: Collection; source: Provider }[] = []
	const count = Math.max(...results.map((r) => r.data?.items.length ?? 0))

	for (let i = 0; i < count; i++)
		for (const [index, r] of results.entries()) {
			const item = r.data?.items[i]

			if (item) rows.push({ item, source: platforms[index].id })
		}

	const pending = results.some((q) => q.isFetching)

	return (
		<View style={styles.container}>
			<View style={styles.summary}>
				{results.map((r, i) => {
					const platform = platforms[i]

					return (
						<Pressable
							accessibilityRole='button'
							accessibilityLabel={'重新搜索' + platform.name}
							key={platform.id}
							disabled={r.isFetching}
							onPress={() => void r.refetch()}
							style={styles.stat}
						>
							<View style={[styles.dot, { backgroundColor: platform.tone }]} />
							<Text style={{ fontSize: 12, color: colors.onSurfaceVariant }}>
								{platform.short}{' '}
								{r.isFetching
									? '…'
									: r.isError
										? '重试'
										: (r.data?.items.length ?? 0)}
							</Text>
						</Pressable>
					)
				})}
			</View>
			<FlatList
				key={page}
				style={styles.container}
				data={rows}
				keyExtractor={(row) => row.source + row.item.id}
				contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 100 }}
				keyboardShouldPersistTaps='handled'
				ListEmptyComponent={
					pending ? (
						<ActivityIndicator style={{ margin: 32 }} />
					) : (
						<Text style={styles.empty}>
							{results.every((r) => r.isError)
								? '暂时无法读取，点击上方平台重试'
								: '没有匹配的歌单'}
						</Text>
					)
				}
				renderItem={({ item: { source, item } }) => {
					const platform = platformFor(source)

					return (
						<Pressable
							accessibilityRole='button'
							testID={'playlist-result-' + source + '-' + item.id}
							style={({ pressed }) => [
								styles.row,
								{ opacity: pressed ? 0.6 : 1 },
							]}
							onPress={() => browse(source, 'popular', item)}
						>
							<Cover
								item={item}
								size={68}
							/>
							<View style={styles.container}>
								<Text
									numberOfLines={2}
									style={styles.title}
								>
									{item.title}
								</Text>
								<Text
									style={{ fontSize: 12, color: colors.onSurfaceVariant }}
									numberOfLines={1}
								>
									{[item.author, item.count > 0 && item.count + ' 首']
										.filter(Boolean)
										.join(' · ')}
								</Text>
								<View style={styles.line}>
									<Text
										style={{
											fontSize: 11,
											fontWeight: '700',
											color: dark ? colors.primary : platform.tone,
										}}
									>
										{platform.name}
									</Text>
									{item.views > 0 && (
										<Text
											style={{ fontSize: 11, color: colors.onSurfaceVariant }}
										>
											{formatChartCount(item.views)} 次播放
										</Text>
									)}
								</View>
							</View>
							<Icon
								source='chevron-right'
								size={19}
								color={colors.outline}
							/>
						</Pressable>
					)
				}}
			/>
			<Pager
				page={page}
				more={results.some((r) => r.data?.more)}
				onChange={setPage}
			/>
		</View>
	)
}

const styles = StyleSheet.create({
	container: { flex: 1, minHeight: 0 },
	summary: {
		flexDirection: 'row',
		justifyContent: 'space-around',
		marginBottom: 4,
	},
	stat: {
		alignItems: 'center',
		flexDirection: 'row',
		gap: 5,
		paddingVertical: 9,
	},
	dot: { width: 7, height: 7, borderRadius: 4 },
	pager: {
		flexDirection: 'row',
		justifyContent: 'space-evenly',
		alignItems: 'center',
		paddingTop: 5,
		borderTopWidth: StyleSheet.hairlineWidth,
	},
	row: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 12,
		paddingVertical: 9,
	},
	line: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
	title: { fontSize: 15, lineHeight: 20, fontWeight: '600', marginBottom: 3 },
	empty: { textAlign: 'center', padding: 30 },
})
