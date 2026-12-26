import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { FlatList, View } from 'react-native'
import { Appbar, Text, TouchableRipple, useTheme } from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import Button from '@/components/common/Button'
import { useSearchInteractions } from '@/features/playlist/remote/search-result/hooks/useSearchInteractions'
import { useModalStore } from '@/hooks/stores/useModalStore'
import { useTracedQuery } from '@/hooks/utils/useTracedQuery'
import { loadMusicChart } from '@/lib/services/musicChart'
import {
	chartNote,
	rankMusic,
	type ChartSnapshot,
	type Entry,
} from '@/lib/utils/musicRank'
import type { BilibiliTrack } from '@/types/core/media'
import { storage } from '@/utils/mmkv'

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

const compact = (n = 0) =>
	n >= 10000 ? (n / 10000).toFixed(1) + '万' : String(n)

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
	const [days, setDays] = useState<7 | 30>(7)
	const { playTrack } = useSearchInteractions()
	const open = useModalStore((s) => s.open)

	const { data, isFetching, refetch, error } = useTracedQuery({
		queryKey: ['bilibili', 'music-chart'],
		span: { name: 'bilibili.music.chart' },
		staleTime: 900000,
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
					icon='refresh'
					disabled={isFetching}
					onPress={() => void refetch()}
				/>
			</Appbar.Header>
			<View style={{ paddingHorizontal: 16, gap: 8 }}>
				<View style={{ flexDirection: 'row', gap: 8 }}>
					{([7, 30] as const).map((d) => (
						<Button
							key={d}
							mode={days === d ? 'contained' : 'contained-tonal'}
							onPress={() => setDays(d)}
						>
							近 {d} 天
						</Button>
					))}
				</View>
				<Text variant='bodySmall'>{chartNote}</Text>
				{data && (
					<Text variant='bodySmall'>
						{data.stale ? '刷新失败，显示缓存 · ' : '更新于 '}
						{new Date(data.updated).toLocaleString()}
					</Text>
				)}
			</View>
			<FlatList
				data={ranked}
				keyExtractor={(item) => item.bvid}
				refreshing={isFetching}
				onRefresh={() => void refetch()}
				contentContainerStyle={{
					padding: 16,
					paddingBottom: insets.bottom + 105,
				}}
				ListEmptyComponent={
					<Text>
						{isFetching
							? '正在获取榜单…'
							: error
								? '榜单加载失败，请下拉重试'
								: '这个时间段暂无歌曲'}
					</Text>
				}
				renderItem={({ item, index }) => {
					const track = toTrack(item)

					return (
						<View style={{ flexDirection: 'row', alignItems: 'center' }}>
							<TouchableRipple
								style={{ flex: 1 }}
								onPress={() => void playTrack(track)}
								accessibilityLabel={'播放 ' + item.title}
							>
								<View
									style={{
										flexDirection: 'row',
										alignItems: 'center',
										gap: 10,
										paddingVertical: 10,
									}}
								>
									<Text
										style={{
											width: 26,
											color:
												index < 3 ? colors.primary : colors.onSurfaceVariant,
										}}
									>
										{index + 1}
									</Text>
									<Image
										source={{ uri: item.pic }}
										style={{ width: 62, height: 50, borderRadius: 8 }}
									/>
									<View style={{ flex: 1 }}>
										<Text numberOfLines={2}>{item.title}</Text>
										<Text
											variant='bodySmall'
											numberOfLines={1}
										>
											{item.owner.name} · {item.tname}
										</Text>
										<Text variant='bodySmall'>
											{compact(item.stat?.view)} 播放 ·{' '}
											{compact(item.stat?.favorite)} 收藏 ·{' '}
											{item.score.toFixed(1)} 分
										</Text>
									</View>
								</View>
							</TouchableRipple>
							<Appbar.Action
								icon='playlist-plus'
								accessibilityLabel='加入歌单'
								onPress={() => open('UpdateTrackLocalPlaylists', { track })}
							/>
						</View>
					)
				}}
			/>
		</View>
	)
}
