import { eq } from 'drizzle-orm'
import { useRouter, useFocusEffect } from 'expo-router'
import { useMemo, useState, useCallback } from 'react'
import { FlatList, View, ScrollView } from 'react-native'
import { Appbar, Button, Text, TextInput } from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { HistoryListItem } from '@/features/history/HistoryListItem'
import db from '@/lib/db/db'
import * as schema from '@/lib/db/schema'
import { trackService } from '@/lib/services/trackService'
import { smartTracks, smartNames } from '@/lib/utils/libraryTools'
import { storage } from '@/utils/mmkv'

async function loadLibrary() {
	const links = await db
		.select({
			track: schema.tracks,
			artist: schema.artists,
			bilibiliMetadata: schema.bilibiliMetadata,
			localMetadata: schema.localMetadata,
			added: schema.playlistTracks.createdAt,
		})
		.from(schema.playlistTracks)
		.innerJoin(
			schema.tracks,
			eq(schema.tracks.id, schema.playlistTracks.trackId),
		)
		.leftJoin(schema.artists, eq(schema.tracks.artistId, schema.artists.id))
		.leftJoin(
			schema.bilibiliMetadata,
			eq(schema.tracks.id, schema.bilibiliMetadata.trackId),
		)
		.leftJoin(
			schema.localMetadata,
			eq(schema.tracks.id, schema.localMetadata.trackId),
		)

	const library = links.flatMap((row) => {
		const track = trackService.formatTrack({
			...row.track,
			artist: row.artist,
			bilibiliMetadata: row.bilibiliMetadata,
			localMetadata: row.localMetadata,
		})

		return track
			? [
					{
						track,
						id: String(track.id),
						added: row.added.getTime(),
						text: track.title + ' ' + (track.artist?.name ?? ''),
					},
				]
			: []
	})

	const records = await db
		.select({
			id: schema.playHistory.trackId,
			date: schema.playHistory.startTime,
		})
		.from(schema.playHistory)

	return {
		library,
		history: records.map((r) => ({ id: String(r.id), date: r.date })),
	}
}

export default function Smart() {
	const router = useRouter()
	const insets = useSafeAreaInsets()
	const [mode, setMode] = useState(0)
	const [days, setDays] = useState(() => storage.getString('smartDays') ?? '30')

	const [minimum, setMinimum] = useState(
		() => storage.getString('smartMinimum') ?? '2',
	)

	const [query, setQuery] = useState(
		() => storage.getString('smartQuery') ?? '',
	)

	const [data, setData] = useState<Awaited<ReturnType<typeof loadLibrary>>>()
	const [error, setError] = useState(false)
	useFocusEffect(
		useCallback(() => {
			let active = true
			setError(false)
			void loadLibrary()
				.then((result) => {
					if (active) setData(result)
				})
				.catch(() => {
					if (active) setError(true)
				})

			return () => {
				active = false
			}
		}, []),
	)

	const valid = [Number(days), Number(minimum)].every(
		(n) => Number.isInteger(n) && n > 0 && n <= 36500,
	)

	const rows = useMemo(
		() =>
			data && valid
				? smartTracks(
						[...data.library],
						data.history,
						mode,
						+days,
						+minimum,
						query,
					)
				: [],
		[data, mode, days, minimum, query, valid],
	)

	return (
		<View style={{ flex: 1, paddingBottom: insets.bottom }}>
			<Appbar.Header>
				<Appbar.BackAction onPress={() => router.back()} />
				<Appbar.Content title='智能歌单' />
			</Appbar.Header>
			<View style={{ paddingHorizontal: 14, gap: 8 }}>
				<ScrollView
					horizontal
					showsHorizontalScrollIndicator={false}
				>
					{smartNames.map((name, i) => (
						<Button
							key={name}
							mode={mode === i ? 'contained' : 'text'}
							onPress={() => setMode(i)}
						>
							{name}
						</Button>
					))}
				</ScrollView>
				<TextInput
					dense
					label='歌名或歌手'
					value={query}
					onChangeText={(v) => {
						setQuery(v)
						storage.set('smartQuery', v)
					}}
				/>
				<View style={{ flexDirection: 'row', gap: 8 }}>
					<TextInput
						dense
						style={{ flex: 1 }}
						label='天数'
						keyboardType='number-pad'
						value={days}
						onChangeText={(v) => {
							setDays(v)

							if (+v > 0) storage.set('smartDays', v)
						}}
					/>
					<TextInput
						dense
						style={{ flex: 1 }}
						label='常听最低次数'
						keyboardType='number-pad'
						value={minimum}
						onChangeText={(v) => {
							setMinimum(v)

							if (+v > 0) storage.set('smartMinimum', v)
						}}
					/>
				</View>
				<Text>
					{error
						? '读取音乐库失败'
						: !valid
							? '请输入 1 到 36500 之间的整数'
							: !data
								? '正在读取歌单…'
								: rows.length + ' 首 · 次数按近 ' + days + ' 天统计'}
				</Text>
			</View>
			<FlatList
				data={rows}
				contentContainerStyle={{ paddingBottom: 110 }}
				keyExtractor={(r) => r.track.uniqueKey}
				renderItem={({ item, index }) => (
					<HistoryListItem
						item={item}
						index={index}
						tracks={rows}
					/>
				)}
			/>
		</View>
	)
}
