import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Alert, FlatList, View } from 'react-native'
import { Appbar, Text, TouchableRipple, useTheme } from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import Button from '@/components/common/Button'
import QuickActions, { playFromList } from '@/components/common/QuickActions'
import { useModalStore } from '@/hooks/stores/useModalStore'
import { useResponsiveLayout } from '@/hooks/ui/useResponsiveLayout'
import { useTracedQuery } from '@/hooks/utils/useTracedQuery'
import { loadMusicChart } from '@/lib/services/musicChart'
import {
	chartNote,
	chartSources,
	type ChartSource,
	chartStatus,
	formatChartCount,
	rankMusic,
	type ChartSnapshot,
	type Entry,
} from '@/lib/utils/musicRank'
import type { BilibiliTrack } from '@/types/core/media'
import { storage } from '@/utils/mmkv'

import PlatformChartList from './PlatformChartList'

function toTrack(v: Entry): BilibiliTrack {
	const date = new Date(v.pubdate * 1000)

	return {
		source: 'bilibili',
		id: v.aid,
		uniqueKey: 'bilibili::' + v.bvid,
		title: v.title,
		coverUrl: v.pic,
		duration: v.duration,
		createdAt: date,
		updatedAt: date,
		artist: {
			source: 'bilibili',
			id: v.owner.mid,
			remoteId: String(v.owner.mid),
			name: v.owner.name,
			avatarUrl: v.owner.face,
			createdAt: date,
			updatedAt: date,
		},
		bilibiliMetadata: {
			bvid: v.bvid,
			cid: null,
			isMultiPage: false,
			videoIsValid: true,
		},
	}
}

function readCache() {
	try {
		// SAFETY: 本机缓存仅由下方查询写入，读取时检查快照结构。
		const snapshot = JSON.parse(
			storage.getString('music_chart') ?? 'null',
		) as ChartSnapshot | null

		return snapshot &&
			Array.isArray(snapshot.items) &&
			Number.isFinite(snapshot.updated)
			? snapshot
			: undefined
	} catch {
		return undefined
	}
}

export default function MusicChart() {
	const router = useRouter()
	const insets = useSafeAreaInsets()
	const { colors } = useTheme()
	const { isCompact } = useResponsiveLayout()
	const [source, setSource] = useState<ChartSource>('bilibili')
	const [days, setDays] = useState<7 | 30>(7)

	const open = useModalStore((s) => s.open)

	const { data, isFetching, refetch, error } = useTracedQuery({
		queryKey: ['bilibili', 'music-chart'],
		enabled: source === 'bilibili',
		span: { name: 'bilibili.music.chart' },
		initialData: readCache,
		initialDataUpdatedAt: () => readCache()?.updated ?? 0,
		staleTime: (query) => (query.state.data?.stale ? 0 : 900000),
		retry: false,
		queryFn: async ({ signal }) => {
			const snapshot = await loadMusicChart(readCache(), true, signal)

			if (!snapshot.stale) storage.set('music_chart', JSON.stringify(snapshot))

			return snapshot
		},
	})

	const ranked = useMemo(() => rankMusic(data?.items ?? [], days), [data, days])

	return (
		<View style={{ flex: 1, backgroundColor: colors.background }}>
			<Appbar.Header>
				<Appbar.BackAction onPress={() => router.back()} />
				<Appbar.Content title='热门歌曲榜' />
				<Appbar.Action
					icon='information-outline'
					accessibilityLabel='排序说明'
					onPress={() =>
						Alert.alert(
							'榜单说明',
							source === 'bilibili'
								? chartNote
								: '按平台热榜原顺序展示前 100 首。点歌时从 B 站匹配音源，长按可手动选版本。',
						)
					}
				/>
				{source === 'bilibili' && (
					<Appbar.Action
						accessibilityLabel='刷新榜单'
						icon='refresh'
						disabled={isFetching}
						onPress={() => void refetch()}
					/>
				)}
			</Appbar.Header>
			<View
				style={{
					flexDirection: 'row',
					paddingHorizontal: 10,
					justifyContent: 'space-around',
					marginBottom: 6,
				}}
			>
				{chartSources.map((s) => (
					<TouchableRipple
						key={s.id}
						accessibilityRole='tab'
						accessibilityState={{ selected: source === s.id }}
						onPress={() => setSource(s.id)}
					>
						<View
							style={{
								paddingVertical: 8,
								paddingHorizontal: 4,
								borderBottomWidth: 2,
								borderBottomColor:
									source === s.id ? colors.primary : 'transparent',
							}}
						>
							<Text
								variant={isCompact ? 'labelMedium' : 'labelLarge'}
								style={{
									color:
										source === s.id ? colors.primary : colors.onSurfaceVariant,
								}}
							>
								{s.name}
							</Text>
						</View>
					</TouchableRipple>
				))}
			</View>
			{source !== 'bilibili' ? (
				<PlatformChartList
					key={source}
					source={source}
				/>
			) : (
				<>
					<View
						style={{
							paddingHorizontal: 12,
							paddingBottom: 6,
							gap: 6,
							flexDirection: 'row',
							flexWrap: 'wrap',
							alignItems: 'center',
						}}
					>
						{([7, 30] as const).map((d) => (
							<Button
								key={d}
								mode={days === d ? 'contained' : 'contained-tonal'}
								onPress={() => setDays(d)}
							>
								近 {d} 天
							</Button>
						))}
						{data && (
							<Text
								variant='bodySmall'
								style={{ marginLeft: 'auto', color: colors.onSurfaceVariant }}
							>
								{chartStatus(data)}
							</Text>
						)}
					</View>
					<FlatList
						key={days}
						data={ranked}
						keyExtractor={(item) => item.bvid}
						refreshing={isFetching}
						onRefresh={() => void refetch()}
						contentContainerStyle={{
							paddingHorizontal: 10,
							paddingBottom: insets.bottom + 105,
						}}
						ListEmptyComponent={
							<Text>
								{isFetching
									? '正在获取榜单…'
									: error
										? '榜单加载失败，请下拉重试'
										: days === 7
											? '近 7 天暂无歌曲，试试近 30 天。'
											: '近 30 天暂无歌曲。'}
							</Text>
						}
						renderItem={({ item, index }) => {
							const track = toTrack(item)

							return (
								<View style={{ flexDirection: 'row', alignItems: 'center' }}>
									<TouchableRipple
										style={{ flex: 1 }}
										onPress={() =>
											void playFromList(ranked.map(toTrack), track)
										}
										accessibilityLabel={
											'播放 ' +
											item.title +
											'，' +
											item.owner.name +
											'，' +
											formatChartCount(item.stat?.view) +
											' 播放，' +
											formatChartCount(item.stat?.favorite) +
											' 收藏，综合分 ' +
											item.score.toFixed(1)
										}
									>
										<View
											style={{
												flexDirection: 'row',
												alignItems: 'center',
												gap: 7,
												paddingVertical: 6,
												minHeight: 54,
											}}
										>
											<Text
												variant='labelMedium'
												style={{
													width: 24,
													textAlign: 'center',
													fontVariant: ['tabular-nums'],
													color:
														index < 3
															? colors.primary
															: colors.onSurfaceVariant,
												}}
											>
												{String(index + 1).padStart(2, '0')}
											</Text>
											<Image
												source={{ uri: item.pic }}
												style={{ width: 40, height: 40, borderRadius: 6 }}
											/>
											<View style={{ flex: 1 }}>
												<Text
													variant='titleSmall'
													numberOfLines={1}
												>
													{item.title}
												</Text>
												<View
													style={{
														flexDirection: 'row',
														alignItems: 'center',
														gap: 4,
													}}
												>
													<Text
														variant='bodySmall'
														numberOfLines={1}
														style={{
															flexShrink: 1,
															color: colors.onSurfaceVariant,
														}}
													>
														{item.owner.name}
													</Text>
													<Text
														variant='bodySmall'
														numberOfLines={1}
														style={{
															color: colors.onSurfaceVariant,
															maxWidth: '82%',
														}}
													>
														{formatChartCount(item.stat?.view)} 播放
														{!isCompact &&
															' · ' +
																formatChartCount(item.stat?.favorite) +
																' 收藏'}
													</Text>
												</View>
											</View>
											<Text
												variant='labelLarge'
												style={{
													color: colors.primary,
													fontVariant: ['tabular-nums'],
												}}
												accessibilityLabel={'综合分 ' + item.score.toFixed(1)}
											>
												{item.score.toFixed(1)}
											</Text>
										</View>
									</TouchableRipple>
									<QuickActions track={track} />
									<Appbar.Action
										icon='playlist-plus'
										accessibilityLabel='加入歌单'
										onPress={() => open('UpdateTrackLocalPlaylists', { track })}
									/>
								</View>
							)
						}}
					/>
				</>
			)}
		</View>
	)
}
