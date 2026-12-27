import { useRouter } from 'expo-router'
import { useState } from 'react'
import { ScrollView, View, FlatList } from 'react-native'
import { Button, Text, List, useTheme } from 'react-native-paper'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useTracedQuery } from '@/hooks/utils/useTracedQuery'
import {
	searchMusicPage,
	searchNames,
	type MusicSource,
} from '@/lib/services/musicSearch'
import { formatChartCount } from '@/lib/utils/musicRank'

import { MusicResults } from './PlatformChartList'

const sources: MusicSource[] = [
	'all',
	'qqmusic',
	'netease',
	'kugou',
	'bilibili',
	'up',
]

export function SourceBar({
	source,
	onChange,
}: {
	source: MusicSource
	onChange: (value: MusicSource) => void
}) {
	const { colors } = useTheme()

	return (
		<View>
			<ScrollView
				horizontal
				showsHorizontalScrollIndicator={false}
				contentContainerStyle={{
					gap: 5,
					paddingHorizontal: 10,
					paddingVertical: 6,
				}}
			>
				{sources.map((s) => (
					<Button
						key={s}
						compact
						mode={source === s ? 'contained-tonal' : 'text'}
						textColor={
							source === s
								? colors.onSecondaryContainer
								: colors.onSurfaceVariant
						}
						onPress={() => onChange(s)}
					>
						{searchNames[s]}
					</Button>
				))}
			</ScrollView>
		</View>
	)
}

export function MusicSearch({
	query,
	source,
}: {
	query: string
	source: MusicSource
}) {
	const [page, setPage] = useState(1)
	const router = useRouter()
	const insets = useSafeAreaInsets()

	const { data, isFetching, error, refetch } = useTracedQuery({
		queryKey: ['music-search', query, source, page],
		span: { name: 'music.search' },
		retry: false,
		staleTime: 120000,
		queryFn: ({ signal }) => searchMusicPage(query, source, page, signal),
	})

	return (
		<>
			<View
				style={{
					flexDirection: 'row',
					alignItems: 'center',
					paddingHorizontal: 12,
				}}
			>
				<Text
					style={{ flex: 1 }}
					variant='bodySmall'
				>
					{error
						? '网络异常，请重试'
						: isFetching
							? '正在搜索…'
							: data?.failed.length
								? data.failed.join('、') + ' 暂不可用'
								: source === 'up'
									? '点击查看 UP 主投稿'
									: '外部歌曲匹配 B 站播放'}{' '}
					· 第 {page} 页
				</Text>
				{page > 1 && (
					<Button
						compact
						onPress={() => setPage(page - 1)}
					>
						上一页
					</Button>
				)}
				{data?.more && (
					<Button
						compact
						onPress={() => setPage(page + 1)}
					>
						下一页
					</Button>
				)}
				{(error || !!data?.failed.length) && (
					<Button
						compact
						onPress={() => void refetch()}
					>
						重试
					</Button>
				)}
			</View>
			{data &&
				(source === 'up' ? (
					<FlatList
						data={data.users}
						refreshing={isFetching}
						onRefresh={() => void refetch()}
						contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}
						keyExtractor={(u) => String(u.id)}
						ListEmptyComponent={<Text>未找到 UP 主</Text>}
						renderItem={({ item }) => (
							<List.Item
								title={item.title}
								description={formatChartCount(item.fans) + ' 粉丝'}
								onPress={() =>
									router.push({
										pathname: '/playlist/remote/uploader/[mid]',
										params: { mid: item.id },
									})
								}
							/>
						)}
					/>
				) : (
					<MusicResults
						key={page}
						empty={
							data.failed.length ? '请稍后重试或切换平台' : '没有找到匹配的歌曲'
						}
						items={data.songs}
						isFetching={isFetching}
						refresh={() => void refetch()}
					/>
				))}
		</>
	)
}
