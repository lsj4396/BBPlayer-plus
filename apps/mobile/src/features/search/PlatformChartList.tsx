import { Image } from 'expo-image'
import { useEffect, useRef, useState } from 'react'
import { FlatList, Modal, View } from 'react-native'
import { Appbar, Text, TouchableRipple, useTheme } from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import Button from '@/components/common/Button'
import QuickActions, {
	playFromList,
	runQuick,
	type QuickAction,
} from '@/components/common/QuickActions'
import { useModalStore } from '@/hooks/stores/useModalStore'
import { useTracedQuery } from '@/hooks/utils/useTracedQuery'
import { searchNames, type SearchSong } from '@/lib/services/musicSearch'
import {
	chartCandidates,
	loadPlatformChart,
} from '@/lib/services/platformCharts'
import {
	platformStatus,
	type ChartSong,
	type PlatformSource,
	type PlatformChart,
} from '@/lib/utils/musicRank'
import type { BilibiliSearchVideo } from '@/types/apis/bilibili'
import type { BilibiliTrack } from '@/types/core/media'
import { storage } from '@/utils/mmkv'
import { parseDurationString } from '@/utils/time'
import toast from '@/utils/toast'

function readPlatform(source: PlatformSource) {
	try {
		// SAFETY: 缓存只存放指定来源的标准化榜单，不含播放链接。
		const data = JSON.parse(
			storage.getString(`chart:${source}`) ?? 'null',
		) as PlatformChart | null

		return data?.source === source &&
			Array.isArray(data.items) &&
			Number.isFinite(data.updated)
			? data
			: undefined
	} catch {
		return undefined
	}
}

function matchedTrack(song: ChartSong, v: BilibiliSearchVideo): BilibiliTrack {
	const date = new Date(v.senddate * 1000)

	return {
		source: 'bilibili',
		id: v.aid,
		uniqueKey: 'bilibili::' + v.bvid,
		title: song.title,
		coverUrl: song.coverUrl || v.pic.replace(/^(http:)?\/\//, 'https://'),
		duration: parseDurationString(v.duration),
		createdAt: date,
		updatedAt: date,
		artist: {
			source: 'bilibili',
			id: v.mid,
			remoteId: String(v.mid),
			name: v.author,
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

type Intent = 'add' | 'play' | 'choose' | QuickAction

type ResultRow = ChartSong & Partial<Pick<SearchSong, 'source' | 'video'>>

interface Picker {
	song: ResultRow
	videos: BilibiliSearchVideo[]
	action: Intent
}

export default function PlatformChartList({
	source,
}: {
	source: PlatformSource
}) {
	const { colors } = useTheme()

	const { data, isFetching, refetch, error } = useTracedQuery({
		queryKey: ['platform-chart', source],
		span: { name: 'platform.chart' },
		retry: false,
		initialData: () => readPlatform(source),
		initialDataUpdatedAt: () => readPlatform(source)?.updated ?? 0,
		staleTime: (query) => (query.state.data?.stale ? 0 : 900000),
		queryFn: async ({ signal }) => {
			const result = await loadPlatformChart(
				source,
				readPlatform(source),
				true,
				signal,
			)

			if (!result.stale) storage.set(`chart:${source}`, JSON.stringify(result))

			return result
		},
	})

	return (
		<>
			<View
				style={{
					paddingHorizontal: 14,
					flexDirection: 'row',
					alignItems: 'center',
				}}
			>
				<Text
					variant='bodySmall'
					style={{ flex: 1, color: colors.onSurfaceVariant }}
				>
					{data ? platformStatus(data) : '点击歌曲匹配 B 站音源'}
				</Text>
				<Appbar.Action
					icon='refresh'
					accessibilityLabel='刷新榜单'
					disabled={isFetching}
					onPress={() => void refetch()}
				/>
			</View>
			<MusicResults
				items={data?.items ?? []}
				isFetching={isFetching}
				refresh={() => void refetch()}
				empty={error ? '平台榜单暂不可用，请下拉重试' : '正在读取榜单…'}
			/>
		</>
	)
}

export function MusicResults({
	items,
	isFetching,
	refresh,
	empty = '没有找到匹配的歌曲',
}: {
	items: ResultRow[]
	isFetching: boolean
	refresh: () => void
	empty?: string
}) {
	const { colors } = useTheme()
	const insets = useSafeAreaInsets()

	const open = useModalStore((s) => s.open)
	const [picker, setPicker] = useState<Picker>()
	const [pending, setPending] = useState<number>()
	const request = useRef<AbortController | null>(null)
	const versions = useRef(new Map<string, BilibiliSearchVideo>())
	useEffect(() => () => request.current?.abort(), [])

	const [, setRevision] = useState(0)

	const version = (song: ResultRow) =>
		song.video ?? versions.current.get(JSON.stringify(song))

	const resolved = (song: ResultRow) => {
		const v = version(song)

		return v ? matchedTrack(song, v) : undefined
	}

	const finish = (
		song: ResultRow,
		video: BilibiliSearchVideo,
		action: Intent,
	) => {
		setPicker(undefined)
		versions.current.set(JSON.stringify(song), video)
		setRevision((n) => n + 1)
		const track = matchedTrack(song, video)

		if (!song.video)
			storage.set(`songArtist:${track.uniqueKey}`, song.artists.join(' / '))

		if (action === 'add') open('UpdateTrackLocalPlaylists', { track })
		else if (action === 'play' || action === 'choose') {
			const playable = items
				.map(resolved)
				.filter((t): t is BilibiliTrack => !!t)

			void playFromList(playable, track)
		} else void runQuick(track, action).catch(() => toast.error('操作未完成'))
	}

	const match = async (song: ResultRow, action: Intent) => {
		request.current?.abort()
		const controller = new AbortController()
		request.current = controller
		const cached = version(song)
		setPending(song.rank)

		try {
			if (cached && action !== 'choose') return finish(song, cached, action)
			const choices = await chartCandidates(song, controller.signal)

			if (controller.signal.aborted) return

			if (action !== 'choose' && choices[0].score > 0)
				finish(song, choices[0].video, action)
			else
				setPicker({
					song,
					action,
					videos: choices.map((v) => v.video),
				})
		} catch {
			if (!controller.signal.aborted)
				toast.error('B 站匹配失败，请稍后重试或登录后再试')
		} finally {
			if (!controller.signal.aborted) setPending(undefined)
		}
	}

	return (
		<>
			<FlatList
				data={items}
				keyExtractor={(song) => String(song.rank)}
				refreshing={isFetching}
				onRefresh={refresh}
				contentContainerStyle={{
					paddingHorizontal: 10,
					paddingBottom: insets.bottom + 105,
				}}
				ListEmptyComponent={<Text>{empty}</Text>}
				renderItem={({ item }) => (
					<View style={{ flexDirection: 'row', alignItems: 'center' }}>
						<TouchableRipple
							style={{ flex: 1 }}
							onPress={() => void match(item, 'play')}
							onLongPress={() => void match(item, 'choose')}
							accessibilityLabel={'匹配 B 站并播放 ' + item.title}
						>
							<View
								style={{
									minHeight: 54,
									flexDirection: 'row',
									alignItems: 'center',
									gap: 7,
									paddingVertical: 6,
								}}
							>
								<Text
									variant='labelMedium'
									style={{
										width: 24,
										textAlign: 'center',
										color:
											item.rank <= 3 ? colors.primary : colors.onSurfaceVariant,
									}}
								>
									{String(item.rank).padStart(2, '0')}
								</Text>
								<Image
									source={item.coverUrl}
									style={{
										width: 40,
										height: 40,
										borderRadius: 6,
										backgroundColor: colors.surfaceVariant,
									}}
								/>
								<View style={{ flex: 1 }}>
									<Text
										variant='titleSmall'
										numberOfLines={1}
									>
										{item.title}
									</Text>
									<Text
										variant='bodySmall'
										numberOfLines={1}
										style={{ color: colors.onSurfaceVariant }}
									>
										{pending === item.rank
											? '正在匹配 B 站…'
											: [
													item.source && searchNames[item.source],
													item.artists.join(' / '),
													item.album,
												]
													.filter(Boolean)
													.join(' · ')}
									</Text>
								</View>
							</View>
						</TouchableRipple>
						<QuickActions
							track={resolved(item)}
							resolve={(action) => void match(item, action)}
						/>
						<Appbar.Action
							icon='playlist-plus'
							accessibilityLabel='匹配并加入歌单'
							onPress={() => void match(item, 'add')}
						/>
					</View>
				)}
			/>
			<Modal
				visible={!!picker}
				transparent
				animationType='fade'
				onRequestClose={() => setPicker(undefined)}
			>
				<View
					style={{
						flex: 1,
						backgroundColor: colors.backdrop,
						justifyContent: 'center',
						padding: 20,
					}}
				>
					<View
						style={{
							backgroundColor: colors.surface,
							padding: 16,
							maxHeight: '80%',
							borderRadius: 18,
						}}
					>
						<Text
							variant='titleMedium'
							numberOfLines={2}
						>
							选择 B 站版本 · {picker?.song.title}
						</Text>
						<FlatList
							data={picker?.videos ?? []}
							keyExtractor={(v) => v.bvid}
							renderItem={({ item }) => (
								<TouchableRipple
									onPress={() =>
										picker && finish(picker.song, item, picker.action)
									}
								>
									<View style={{ paddingVertical: 9 }}>
										<Text numberOfLines={2}>{item.title}</Text>
										<Text variant='bodySmall'>
											{item.duration} · {item.author}
										</Text>
									</View>
								</TouchableRipple>
							)}
						/>
						<Button onPress={() => setPicker(undefined)}>取消</Button>
					</View>
				</View>
			</Modal>
		</>
	)
}
