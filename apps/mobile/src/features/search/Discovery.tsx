import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import {
	Pressable,
	RefreshControl,
	ScrollView,
	StyleSheet,
	View,
} from 'react-native'
import {
	ActivityIndicator,
	Button,
	Icon,
	Text,
	useTheme,
} from 'react-native-paper'

import { useGlass } from '@/components/common/Glass'
import { useResponsiveLayout } from '@/hooks/ui/useResponsiveLayout'
import type { Collection, Provider } from '@/lib/services/musicCatalog.mjs'
import { formatChartCount } from '@/lib/utils/musicRank'

import {
	platformFor,
	platforms,
	useCatalog,
	type CatalogKind,
} from './catalogQueries'

export function useBrowse() {
	const router = useRouter()

	return (source: Provider, kind: CatalogKind, item?: Collection) =>
		router.push({
			pathname: '/music-chart',
			params: item
				? {
						source,
						kind,
						id: item.id,
						title: item.title,
						author: item.author,
						cover: item.cover,
						date: item.date ?? '',
					}
				: { source, kind },
		})
}

export function PlatformTabs({
	source,
	onChange,
}: {
	source: Provider
	onChange: (s: Provider) => void
}) {
	const glass = useGlass()
	const { colors, dark } = useTheme()

	return (
		<View style={[glass.panel, styles.tabs]}>
			{platforms.map((p) => {
				const selected = source === p.id

				return (
					<Pressable
						testID={'source-' + p.id}
						key={p.id}
						accessibilityRole='tab'
						accessibilityState={{ selected }}
						onPress={() => onChange(p.id)}
						style={[
							styles.tab,
							{
								backgroundColor: selected
									? dark
										? colors.primaryContainer
										: p.tone + '15'
									: 'transparent',
							},
						]}
					>
						<Text
							numberOfLines={1}
							style={{
								fontWeight: selected ? '700' : '500',
								fontSize: 13,
								color: selected
									? dark
										? colors.onPrimaryContainer
										: p.tone
									: colors.onSurfaceVariant,
							}}
						>
							{p.name}
						</Text>
					</Pressable>
				)
			})}
		</View>
	)
}

export function Cover({
	item,
	size = 56,
}: {
	item: Collection
	size?: number
}) {
	const { colors } = useTheme()

	return (
		<View
			style={{
				width: size,
				height: size,
				borderRadius: 15,
				borderWidth: 1,
				borderColor: colors.outlineVariant,
				overflow: 'hidden',
				alignItems: 'center',
				justifyContent: 'center',
				backgroundColor: colors.surfaceVariant,
			}}
		>
			<Icon
				source='playlist-music'
				size={26}
				color={colors.onSurfaceVariant}
			/>
			{!!item.cover && (
				<Image
					recyclingKey={item.cover}
					source={item.cover}
					style={StyleSheet.absoluteFill}
					contentFit='cover'
					transition={160}
				/>
			)}
		</View>
	)
}

export function CollectionTile({
	item,
	source,
	width,
	kind,
}: {
	item: Collection
	source: Provider
	width: number
	kind: CatalogKind
}) {
	const browse = useBrowse()
	const { colors } = useTheme()

	return (
		<Pressable
			testID={'collection-' + source + '-' + item.id}
			style={({ pressed }) => ({ width, opacity: pressed ? 0.65 : 1 })}
			onPress={() => browse(source, kind, item)}
			accessibilityRole='button'
		>
			<View style={{ position: 'relative' }}>
				<Cover
					item={item}
					size={width}
				/>
				{item.views > 0 && (
					<View style={styles.views}>
						<Icon
							source='headphones'
							size={12}
							color='#fff'
						/>
						<Text style={styles.viewsText}>{formatChartCount(item.views)}</Text>
					</View>
				)}
			</View>
			<Text
				style={styles.tileTitle}
				numberOfLines={2}
			>
				{item.title}
			</Text>
			{kind === 'chart' && !!item.date && (
				<Text
					numberOfLines={1}
					style={{ fontSize: 11, color: colors.onSurfaceVariant }}
				>
					{item.date}
				</Text>
			)}
		</Pressable>
	)
}

export function CatalogStatus({
	loading,
	error,
	retry,
}: {
	loading: boolean
	error: boolean
	retry: () => void
}) {
	if (loading) return <ActivityIndicator style={{ marginVertical: 24 }} />

	if (!error) return null

	return (
		<Button
			icon='refresh'
			onPress={retry}
		>
			加载失败，点击重试
		</Button>
	)
}

function Heading({ title, onPress }: { title: string; onPress: () => void }) {
	const { colors } = useTheme()

	return (
		<Pressable
			accessibilityRole='button'
			style={styles.heading}
			onPress={onPress}
		>
			<Text style={styles.headingTitle}>{title}</Text>
			<Text style={{ color: colors.onSurfaceVariant, fontSize: 13 }}>全部</Text>
			<Icon
				source='chevron-right'
				size={19}
				color={colors.onSurfaceVariant}
			/>
		</Pressable>
	)
}

export default function Discovery({ onSearch }: { onSearch: () => void }) {
	const glass = useGlass()
	const { dark } = useTheme()
	const [source, setSource] = useState<Provider>('qq')
	const charts = useCatalog(source, 'chart')
	const popular = useCatalog(source, 'popular')
	const { width, isTablet, isCompact } = useResponsiveLayout()
	const across = isTablet ? 5 : 3
	const [available, setAvailable] = useState(width - 32)
	const size = Math.max(1, Math.floor((available - 10 * (across - 1)) / across))
	const browse = useBrowse()
	const router = useRouter()

	const highlights = [...(charts.data ?? [])]
		.sort(
			(a, b) =>
				Number(!/^(新歌榜|热歌榜|飙升榜|TOP500)$/.test(a.title)) -
				Number(!/^(新歌榜|热歌榜|飙升榜|TOP500)$/.test(b.title)),
		)
		.slice(0, 3)

	const accent = dark ? '#66E5BC' : '#00865C'

	return (
		<ScrollView
			showsVerticalScrollIndicator={false}
			contentContainerStyle={{ paddingBottom: 24 }}
			onLayout={(e) => setAvailable(e.nativeEvent.layout.width)}
			refreshControl={
				<RefreshControl
					refreshing={charts.isRefetching || popular.isRefetching}
					onRefresh={() => {
						void charts.refetch()
						void popular.refetch()
					}}
				/>
			}
		>
			<View style={[glass.panel, styles.shortcuts]}>
				{[
					{
						label: '排行榜',
						icon: 'chart-bar',
						go: () => browse(source, 'chart'),
					},
					{
						label: '热门歌单',
						icon: 'playlist-music',
						go: () => browse(source, 'popular'),
					},
					{ label: '搜歌单', icon: 'text-search', go: onSearch },
					{
						label: '最近播放',
						icon: 'history',
						go: () => router.push('/playlist/recently'),
					},
				].map((shortcut) => (
					<Pressable
						testID={'discover-' + shortcut.icon}
						key={shortcut.label}
						accessibilityRole='button'
						style={styles.shortcut}
						onPress={shortcut.go}
					>
						<View
							style={[
								styles.icon,
								{ backgroundColor: dark ? '#1B4039' : '#DEF8EF' },
							]}
						>
							<Icon
								source={shortcut.icon}
								size={23}
								color={accent}
							/>
						</View>
						<Text style={{ fontSize: 12, fontWeight: '500' }}>
							{shortcut.label}
						</Text>
					</Pressable>
				))}
			</View>
			<PlatformTabs
				source={source}
				onChange={setSource}
			/>
			<Heading
				title='精选榜单'
				onPress={() => browse(source, 'chart')}
			/>
			<CatalogStatus
				loading={charts.isPending}
				error={charts.isError}
				retry={() => void charts.refetch()}
			/>
			<View style={styles.highlights}>
				{highlights.map((item, index) => (
					<Pressable
						key={item.id}
						style={{ flex: 1 }}
						onPress={() => browse(source, 'chart', item)}
						accessibilityRole='button'
					>
						<LinearGradient
							colors={
								index === 0
									? ['#068D76', '#145457']
									: index === 1
										? ['#E27055', '#9B355F']
										: ['#6874E1', '#4E388B']
							}
							start={{ x: 0, y: 0 }}
							end={{ x: 1, y: 1 }}
							style={[styles.feature, { height: isCompact ? 96 : 112 }]}
						>
							<View style={styles.disc}>
								<Image
									source={item.cover}
									style={styles.discCover}
								/>
							</View>
							<Text style={styles.source}>
								{platformFor(source).short} · 榜单
							</Text>
							<Text
								style={styles.chartTitle}
								numberOfLines={1}
								adjustsFontSizeToFit
							>
								{item.title}
							</Text>
							<Icon
								source='play-circle'
								color='#FFFFFFEE'
								size={22}
							/>
						</LinearGradient>
					</Pressable>
				))}
			</View>
			<Heading
				title='热门歌单'
				onPress={() => browse(source, 'popular')}
			/>
			<CatalogStatus
				loading={popular.isPending}
				error={popular.isError}
				retry={() => void popular.refetch()}
			/>
			<View style={styles.grid}>
				{popular.data?.slice(0, across * 3).map((item) => (
					<CollectionTile
						key={item.id}
						item={item}
						width={size}
						source={source}
						kind='popular'
					/>
				))}
			</View>
		</ScrollView>
	)
}

const styles = StyleSheet.create({
	tabs: {
		padding: 4,
		borderRadius: 24,
		flexDirection: 'row',
		alignItems: 'center',
		gap: 4,
	},
	tab: { flex: 1, borderRadius: 20, paddingVertical: 9, alignItems: 'center' },
	shortcuts: {
		flexDirection: 'row',
		justifyContent: 'space-around',
		marginTop: 4,
		paddingVertical: 12,
		marginBottom: 12,
	},
	shortcut: { alignItems: 'center', gap: 5, flex: 1 },
	icon: {
		height: 42,
		width: 42,
		borderRadius: 17,
		alignItems: 'center',
		justifyContent: 'center',
	},
	heading: {
		flexDirection: 'row',
		alignItems: 'center',
		marginTop: 19,
		marginBottom: 12,
	},
	headingTitle: { fontSize: 19, fontWeight: '800', flex: 1 },
	highlights: { flexDirection: 'row', gap: 10 },
	feature: {
		borderColor: '#ffffff40',
		borderWidth: 1,
		borderRadius: 16,
		overflow: 'hidden',
		padding: 11,
		justifyContent: 'space-between',
	},
	disc: {
		position: 'absolute',
		right: -23,
		bottom: -25,
		width: 92,
		height: 92,
		borderRadius: 46,
		borderWidth: 7,
		borderColor: '#ffffff18',
		backgroundColor: '#151D34B0',
		justifyContent: 'center',
		alignItems: 'center',
	},
	discCover: { width: 54, height: 54, borderRadius: 27 },
	source: { color: '#FFFFFFDB', fontSize: 11, fontWeight: '500' },
	chartTitle: {
		fontSize: 19,
		fontWeight: '900',
		color: '#fff',
		marginBottom: 13,
	},
	views: {
		position: 'absolute',
		right: 5,
		bottom: 5,
		backgroundColor: '#04130E88',
		paddingHorizontal: 6,
		paddingVertical: 3,
		borderRadius: 12,
		flexDirection: 'row',
		gap: 3,
		alignItems: 'center',
	},
	viewsText: { fontSize: 10, color: '#fff' },
	grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 16 },
	tileTitle: { fontSize: 13, fontWeight: '600', lineHeight: 18, marginTop: 7 },
})
