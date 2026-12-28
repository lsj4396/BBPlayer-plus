import { Image } from 'expo-image'
import { useIsFocused } from 'expo-router'
import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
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
import { syncFacade } from '@/lib/facades/syncBilibiliPlaylist'
import { searchNames, type SearchSong } from '@/lib/services/musicSearch'
import { chartCandidates } from '@/lib/services/platformCharts'
import type { ChartSong } from '@/lib/utils/musicRank'
import type { BilibiliSearchVideo } from '@/types/apis/bilibili'
import type { BilibiliTrack } from '@/types/core/media'
import { storage } from '@/utils/mmkv'
import { addToQueue } from '@/utils/player'
import { parseDurationString } from '@/utils/time'
import toast from '@/utils/toast'

import CatalogImport, { type CatalogImportOptions } from './CatalogImport'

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

export function MusicResults({
	items,
	isFetching,
	refresh,
	collection = false,
	importOptions,
	footer,
	empty = '没有找到匹配的歌曲',
}: {
	items: ResultRow[]
	isFetching: boolean
	refresh: () => void
	collection?: boolean
	importOptions?: CatalogImportOptions
	footer?: ReactElement
	empty?: string
}) {
	const { colors } = useTheme()
	const insets = useSafeAreaInsets()

	const open = useModalStore((s) => s.open)
	const [picker, setPicker] = useState<Picker>()
	const [pending, setPending] = useState<number>()
	const request = useRef<AbortController | null>(null)
	const versions = useRef(new Map<string, BilibiliSearchVideo>())
	const focused = useIsFocused()
	const [progress, setProgress] = useState('')
	const [importing, setImporting] = useState(false)
	const closeImport = useCallback(() => setImporting(false), [])

	const stop = () => {
		request.current?.abort()
		setProgress('')
		setPending(undefined)
		setPicker(undefined)
	}

	useEffect(() => {
		if (!focused) stop()

		return () => request.current?.abort()
	}, [focused])
	useEffect(() => {
		stop()
	}, [items])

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
		stop()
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

	// 原生队列只接收已匹配的 B 站曲目。按当前筛选顺序逐首匹配，取消后不再追加。
	const batch = async (play: boolean) => {
		stop()
		const controller = new AbortController()
		request.current = controller
		const seen = new Set<string>()
		let added = 0

		try {
			for (const [i, song] of items.entries()) {
				if (controller.signal.aborted) return
				setProgress('正在匹配 ' + (i + 1) + ' / ' + items.length)
				let video = version(song)

				if (!video) {
					try {
						const choices = await chartCandidates(song, controller.signal)

						if (choices[0]?.score > 0) video = choices[0].video
					} catch {
						if (controller.signal.aborted) return
					}
				}

				if (!video || controller.signal.aborted || seen.has(video.bvid))
					continue
				seen.add(video.bvid)
				versions.current.set(JSON.stringify(song), video)
				const track = matchedTrack(song, video)
				storage.set(`songArtist:${track.uniqueKey}`, song.artists.join(' / '))
				const saved = await syncFacade.addTrackToLocal(track)

				if (controller.signal.aborted) return

				if (saved.isErr()) continue
				const first = play && added === 0

				const ok = await addToQueue({
					tracks: [track],
					clearQueue: first,
					playNow: first,
					playNext: false,
				})

				if (!ok) break
				added++
			}

			if (!controller.signal.aborted)
				toast.show(
					'已加入 ' + added + ' 首，跳过 ' + (items.length - added) + ' 首',
				)
		} finally {
			if (!controller.signal.aborted) setProgress('')
		}
	}

	return (
		<>
			{importing && importOptions && (
				<CatalogImport
					{...importOptions}
					close={closeImport}
					match={async (song, signal) => {
						let video = version(song)

						if (!video) {
							const [first] = await chartCandidates(song, signal)

							if (!first || first.score <= 0 || signal.aborted) return
							video = first.video
							versions.current.set(JSON.stringify(song), video)
						}

						return matchedTrack(song, video)
					}}
				/>
			)}
			{collection && items.length > 0 && (
				<View
					style={{
						flexDirection: 'row',
						alignItems: 'center',
						paddingHorizontal: 12,
						flexWrap: 'wrap',
						gap: 6,
						paddingVertical: 5,
					}}
				>
					{progress ? (
						<>
							<Text style={{ flex: 1 }}>{progress}</Text>
							<Button onPress={stop}>停止</Button>
						</>
					) : (
						<>
							<Button
								compact
								mode='contained'
								icon='play'
								onPress={() => void batch(true)}
							>
								播放列表
							</Button>
							<Button
								compact
								mode='contained-tonal'
								icon='playlist-plus'
								onPress={() => void batch(false)}
							>
								加入队列
							</Button>
							{importOptions && (
								<Button
									compact
									mode='outlined'
									testID='catalog-import'
									onPress={() => {
										stop()
										setImporting(true)
									}}
								>
									批量导入
								</Button>
							)}
						</>
					)}
				</View>
			)}
			<FlatList
				style={{ flex: 1 }}
				keyboardShouldPersistTaps='handled'
				ListFooterComponent={footer}
				data={items}
				keyExtractor={(song) => String(song.rank)}
				refreshing={isFetching}
				onRefresh={refresh}
				contentContainerStyle={{
					paddingHorizontal: 10,
					paddingBottom: insets.bottom + 105,
				}}
				ListEmptyComponent={
					<Text
						style={{
							textAlign: 'center',
							marginTop: 26,
							color: colors.onSurfaceVariant,
						}}
					>
						{empty}
					</Text>
				}
				renderItem={({ item }) => (
					<View style={{ flexDirection: 'row', alignItems: 'center' }}>
						<TouchableRipple
							testID={'catalog-song-' + item.rank}
							style={{ flex: 1 }}
							onPress={() => void match(item, 'play')}
							onLongPress={() => void match(item, 'choose')}
							accessibilityLabel={'匹配 B 站并播放 ' + item.title}
						>
							<View
								style={{
									minHeight: 64,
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
										width: 44,
										height: 44,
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
