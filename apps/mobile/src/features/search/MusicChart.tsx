import { useIsFocused, useLocalSearchParams, useRouter } from 'expo-router'
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { Appbar, Button, Searchbar, Text, useTheme } from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { MAX_WIDTH, useResponsiveLayout } from '@/hooks/ui/useResponsiveLayout'
import { useTracedInfiniteQuery } from '@/hooks/utils/useTracedQuery'
import { queryClient } from '@/lib/config/queryClient'
import {
	loadChartTracks,
	loadPlaylist,
	imageUrl,
	type Provider,
	type Collection,
	type CatalogPage,
} from '@/lib/services/musicCatalog.mjs'

import {
	platformFor,
	transport,
	useCatalog,
	type CatalogKind,
} from './catalogQueries'
import { CatalogStatus, CollectionTile, Cover, PlatformTabs } from './Discovery'
import { MusicResults } from './PlatformChartList'

function Directory({
	initial,
	kind,
}: {
	initial: Provider
	kind: CatalogKind
}) {
	const [source, setSource] = useState(initial)

	const { data, isFetching, isPending, isError, refetch } = useCatalog(
		source,
		kind,
	)

	const { width, isTablet, isExpanded } = useResponsiveLayout()
	const { colors } = useTheme()
	const insets = useSafeAreaInsets()
	const router = useRouter()
	const across = isExpanded ? 6 : isTablet ? 4 : 3
	const [available, setAvailable] = useState(Math.min(MAX_WIDTH.content, width))

	const size = Math.max(
		1,
		Math.floor((available - 32 - (across - 1) * 12) / across),
	)

	const groups = new Map<string, Collection[]>()

	for (const item of data ?? []) {
		const name =
			kind === 'popular'
				? '播放量从高到低'
				: item.author || platformFor(source).name + '排行榜'

		const rows = groups.get(name) ?? []
		rows.push(item)
		groups.set(name, rows)
	}

	return (
		<>
			<Appbar.Header>
				<Appbar.BackAction onPress={() => router.back()} />
				<Appbar.Content title={kind === 'chart' ? '排行榜' : '热门歌单'} />
				<Appbar.Action
					icon='refresh'
					accessibilityLabel='刷新'
					disabled={isFetching}
					onPress={() => void refetch()}
				/>
			</Appbar.Header>
			<View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
				<PlatformTabs
					source={source}
					onChange={setSource}
				/>
			</View>
			<ScrollView
				key={source}
				onLayout={(e) => setAvailable(e.nativeEvent.layout.width)}
				contentContainerStyle={{
					paddingHorizontal: 16,
					paddingBottom: insets.bottom + 108,
				}}
			>
				<CatalogStatus
					loading={isPending}
					error={isError && !data}
					retry={() => void refetch()}
				/>
				{isError && data && (
					<Text style={{ color: colors.onSurfaceVariant }}>
						刷新失败，正在显示上次的结果
					</Text>
				)}
				{Array.from(groups, ([title, rows]) => (
					<View key={title}>
						<Text style={styles.groupTitle}>
							{title}{' '}
							<Text style={{ color: colors.onSurfaceVariant, fontSize: 13 }}>
								{' '}
								· {rows.length}
							</Text>
						</Text>
						<View style={styles.grid}>
							{rows.map((item) => (
								<CollectionTile
									key={item.id}
									source={source}
									item={item}
									kind={kind}
									width={size}
								/>
							))}
						</View>
					</View>
				))}
			</ScrollView>
		</>
	)
}

function CollectionDetail({
	id,
	title,
	source,
	kind,
	author,
	cover,
	date,
}: {
	id: string
	title: string
	source: Provider
	kind: CatalogKind
	author?: string
	cover?: string
	date?: string
}) {
	const [text, setText] = useState('')
	const query = useDeferredValue(text.trim().toLowerCase())
	const router = useRouter()
	const focused = useIsFocused()
	const { colors } = useTheme()
	const { isCompact } = useResponsiveLayout()
	const chart = kind === 'chart'

	const {
		data,
		hasNextPage,
		fetchNextPage,
		isFetching,
		isFetchingNextPage,
		refetch,
		isError,
		isFetchNextPageError,
		error,
	} = useTracedInfiniteQuery({
		queryKey: ['discovery', 'detail', kind, source, id],
		span: { name: 'music.collection' },
		initialPageParam: 1,
		staleTime: 900000,
		retry: false,
		queryFn: async ({ pageParam, signal }) => {
			const load = kind === 'chart' ? loadChartTracks : loadPlaylist

			const result = await load(transport(signal), source, id, pageParam)

			const cached = queryClient.getQueryData<{ pages: CatalogPage[] }>([
				'discovery',
				'detail',
				kind,
				source,
				id,
			])

			const prev = cached?.pages[pageParam - 2]

			if (
				prev?.items.length &&
				prev.items.length === result.items.length &&
				prev.items.every((t, i) => result.items[i].key === t.key)
			)
				throw Error('平台重复返回上一页')

			return result
		},
		getNextPageParam: (last, pages) => {
			if (!last.more || !last.items.length) return undefined

			if (pages.length > 1 && pages[0].items[0]?.key === last.items[0]?.key)
				return undefined

			if (pages[0].date && last.date && pages[0].date !== last.date)
				return undefined

			return pages.length + 1
		},
	})

	const songs = useMemo(() => {
		const seen = new Set<string>()

		const items =
			data?.pages
				.filter(
					(p) =>
						!p.date || !data.pages[0].date || p.date === data.pages[0].date,
				)
				.flatMap((p) => p.items) ?? []

		return items
			.filter((item) => {
				if (seen.has(item.key)) return false
				seen.add(item.key)

				return true
			})
			.map((item, i) => ({ ...item, rank: i + 1 }))
	}, [data])

	const visible = useMemo(() => {
		if (!query) return songs
		const terms = query.split(/\s+/)

		return songs.filter((song) => {
			const haystack = [song.title, ...song.artists, song.album]
				.join(' ')
				.toLowerCase()

			return terms.every((t) => haystack.includes(t))
		})
	}, [songs, query])

	useEffect(() => {
		if (focused && query && hasNextPage && !isFetching && !isError)
			void fetchNextPage()
	}, [focused, query, hasNextPage, isFetching, isError, fetchNextPage, data])
	const total = data?.pages[0]?.total ?? 0

	const retry = () =>
		isFetchNextPageError ? void fetchNextPage() : void refetch()

	return (
		<>
			<Appbar.Header style={{ height: 48 }}>
				<Appbar.BackAction onPress={() => router.back()} />
				<Appbar.Content
					title={platformFor(source).name + (chart ? ' · 排行榜' : ' · 歌单')}
					titleStyle={{ fontSize: 16 }}
				/>
				<Appbar.Action
					icon='refresh'
					disabled={isFetching}
					accessibilityLabel='刷新歌曲'
					onPress={() => void refetch()}
				/>
			</Appbar.Header>
			<View style={styles.detail}>
				{!isCompact && !text && (
					<View
						style={[styles.intro, { backgroundColor: colors.elevation.level1 }]}
					>
						<Cover
							item={{
								id,
								title,
								cover: imageUrl(cover),
								author: author ?? '',
								count: total,
								views: 0,
							}}
							size={76}
						/>
						<View style={{ flex: 1 }}>
							<Text
								style={styles.name}
								numberOfLines={2}
							>
								{title}
							</Text>
							<Text
								numberOfLines={1}
								variant='bodySmall'
								style={{ color: colors.onSurfaceVariant, marginTop: 6 }}
							>
								{[author, date, total > 0 && total + ' 首']
									.filter(Boolean)
									.join(' · ')}
							</Text>
						</View>
					</View>
				)}
				{(isCompact || !!text) && (
					<Text
						numberOfLines={1}
						style={styles.name}
					>
						{title}
					</Text>
				)}
				<Searchbar
					testID='online-playlist-search'
					placeholder={chart ? '榜单内搜索歌曲、歌手' : '歌单内搜索歌曲、歌手'}
					value={text}
					onChangeText={setText}
					style={{
						height: 42,
						borderRadius: 22,
						backgroundColor: colors.surfaceVariant,
					}}
					inputStyle={{ minHeight: 42, fontSize: 14 }}
				/>
				<View style={styles.summary}>
					<Text
						variant='bodySmall'
						style={{ flex: 1, color: colors.onSurfaceVariant }}
					>
						{query
							? '匹配 ' + visible.length + ' 首'
							: songs.length + ' 首 · 长按选版本'}
						{isFetching
							? ' · 加载中…'
							: total > songs.length
								? ' · 已载入 ' + songs.length + '/' + total
								: ''}
					</Text>
					{isError && <Text>{error?.message || '加载失败'}</Text>}
					{isError && (
						<Button
							compact
							onPress={retry}
						>
							重试
						</Button>
					)}
				</View>
			</View>
			<MusicResults
				items={visible}
				importOptions={{
					title,
					query: text.trim(),
					readPage: async (page, signal) => {
						const cached = data?.pages[page - 1]

						if (cached) return cached
						const load = chart ? loadChartTracks : loadPlaylist

						return load(transport(signal), source, id, page)
					},
				}}
				isFetching={isFetching && !isFetchingNextPage}
				refresh={() => void refetch()}
				collection
				empty={
					isFetching
						? '正在查找歌曲…'
						: isError
							? '加载失败，请重试'
							: query
								? '未找到匹配的歌曲'
								: '暂无可用歌曲'
				}
				footer={
					hasNextPage ? (
						<Button
							loading={isFetchingNextPage}
							disabled={isFetching}
							onPress={() => void fetchNextPage()}
						>
							{isFetchNextPageError ? '重试' : '加载更多'}
						</Button>
					) : undefined
				}
			/>
		</>
	)
}

export default function MusicChart() {
	const { colors } = useTheme()

	const params = useLocalSearchParams<{
		id?: string
		title?: string
		source?: string
		kind?: string
		date?: string
		cover?: string
		author?: string
	}>()

	const source = platformFor(params.source).id
	const kind = params.kind === 'popular' ? 'popular' : 'chart'

	return (
		<View style={{ flex: 1, backgroundColor: colors.background }}>
			<View style={styles.content}>
				{params.id ? (
					<CollectionDetail
						id={params.id}
						title={params.title || '歌曲列表'}
						source={source}
						kind={kind}
						author={params.author}
						date={params.date}
						cover={params.cover}
					/>
				) : (
					<Directory
						initial={source}
						kind={kind}
					/>
				)}
			</View>
		</View>
	)
}

const styles = StyleSheet.create({
	content: {
		flex: 1,
		width: '100%',
		maxWidth: MAX_WIDTH.content,
		alignSelf: 'center',
	},
	grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 17 },
	groupTitle: {
		fontWeight: '700',
		fontSize: 18,
		marginTop: 14,
		marginBottom: 12,
	},
	detail: { paddingHorizontal: 16, gap: 8 },
	intro: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 14,
		padding: 12,
		borderRadius: 18,
	},
	name: { fontWeight: '700', fontSize: 18, lineHeight: 24 },
	summary: { flexDirection: 'row', alignItems: 'center', minHeight: 22 },
})
