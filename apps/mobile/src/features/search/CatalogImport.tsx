import { useIsFocused } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Keyboard, Modal, ScrollView, StyleSheet, View } from 'react-native'
import { Button, List, Text, TextInput, useTheme } from 'react-native-paper'

import { usePlaylistLists } from '@/hooks/queries/db/playlist'
import {
	copyPlaylistTracks,
	type ImportTarget,
} from '@/lib/facades/playlistImport'
import { prepareCatalogImport } from '@/lib/services/catalogImport.mjs'
import type { CatalogPage, CatalogTrack } from '@/lib/services/musicCatalog.mjs'
import { isLikedPlaylist } from '@/lib/utils/likedPlaylist'
import type { BilibiliTrack } from '@/types/core/media'
import toast from '@/utils/toast'

import { saveCatalogTracks } from './saveCatalogTracks'

export interface CatalogImportOptions {
	title: string
	query: string
	readPage: (page: number, signal: AbortSignal) => Promise<CatalogPage>
}

type Props = CatalogImportOptions & {
	match: (
		song: CatalogTrack & { rank: number },
		signal: AbortSignal,
	) => Promise<BilibiliTrack | undefined>
	close: () => void
}

type LocalSelection = {
	trackIds: number[]
	sourceId: number
	sourceLiked: boolean
	close: () => void
}

export default function CatalogImport(props: Props | LocalSelection) {
	const { close } = props
	const local = 'trackIds' in props
	const title = local ? '' : props.title
	const query = local ? '' : props.query
	const { colors } = useTheme()
	const { data, isError, refetch } = usePlaylistLists()
	const [name, setName] = useState(title)
	const [newList, setNewList] = useState(false)
	const [progress, setProgress] = useState('')
	const [error, setError] = useState('')
	const [saving, setSaving] = useState(false)
	const request = useRef<AbortController | null>(null)
	const focused = useIsFocused()

	useEffect(() => {
		if (!focused) close()

		return () => request.current?.abort()
	}, [focused, close])

	const cancel = () => {
		if (saving) return
		request.current?.abort()
		close()
	}

	const start = async (target: ImportTarget) => {
		if (request.current) return

		if (target === 'new' && (!name.trim() || name.trim() === '我喜欢'))
			return setError('请输入其他歌单名称')

		if (
			target === 'new' &&
			data?.some((p) => p.type === 'local' && p.title === name.trim())
		)
			return setError('同名歌单已存在，请返回选择或修改名称')
		Keyboard.dismiss()
		const controller = new AbortController()
		const { signal } = controller
		request.current = controller
		setError('')

		try {
			if (local) {
				setSaving(true)
				setProgress('正在保存歌单…')

				const count = await copyPlaylistTracks(
					target,
					name.trim(),
					props.trackIds,
				)

				if (!signal.aborted) {
					close()
					toast.success(
						'已添加 ' +
							count +
							' 首，跳过 ' +
							(props.trackIds.length - count) +
							' 首',
					)
				}

				return
			}

			const { readPage, match } = props

			const result = await prepareCatalogImport({
				query,
				active: () => !signal.aborted,
				progress: setProgress,
				readPage: (page) => readPage(page, signal),
				match: async (song) => {
					const track = await match(song, signal)

					if (!track) return

					return {
						bvid: track.bilibiliMetadata.bvid,
						value: { track, artist: song.artists.join(' / ') },
					}
				},
			})

			if (!result || signal.aborted) return

			if (!result.tracks.length)
				return setError('没有可导入的匹配歌曲，请检查网络或手动选版')
			setSaving(true)
			setProgress('正在保存歌单…')
			const count = await saveCatalogTracks(target, name.trim(), result.tracks)

			if (signal.aborted) return
			close()
			toast.success(`已导入 ${count} 首，跳过 ${result.total - count} 首`)
		} catch {
			if (!signal.aborted) setError('导入失败，请检查网络及目标歌单后重试')
		} finally {
			request.current = null

			if (!signal.aborted) {
				setSaving(false)
				setProgress('')
			}
		}
	}

	return (
		<Modal
			transparent
			animationType='fade'
			onRequestClose={cancel}
		>
			<View style={[styles.backdrop, { backgroundColor: colors.backdrop }]}>
				<View style={[styles.panel, { backgroundColor: colors.surface }]}>
					<Text variant='titleLarge'>{local ? '加入歌单' : '批量导入'}</Text>
					<Text
						variant='bodyMedium'
						style={{ color: colors.onSurfaceVariant }}
					>
						{local
							? '已选 ' + props.trackIds.length + ' 首，自动跳过重复曲目。'
							: (query ? '导入全部筛选结果' : '导入全部歌曲') +
								'，自动匹配 B 站版本，跳过重复和未匹配曲目。'}
					</Text>
					{progress ? (
						<Text testID='catalog-import-progress'>{progress}</Text>
					) : newList ? (
						<>
							<TextInput
								mode='outlined'
								label='新歌单名称'
								testID='catalog-import-name'
								value={name}
								onChangeText={setName}
							/>
							<Button
								mode='contained'
								testID='catalog-import-confirm'
								onPress={() => void start('new')}
							>
								新建并导入
							</Button>
							<Button
								onPress={() => {
									setNewList(false)
									setError('')
								}}
							>
								返回选择歌单
							</Button>
						</>
					) : (
						<ScrollView keyboardShouldPersistTaps='handled'>
							{(!local || !props.sourceLiked) && (
								<List.Item
									title='我喜欢'
									testID='catalog-import-liked'
									left={(p) => (
										<List.Icon
											{...p}
											icon='heart'
										/>
									)}
									onPress={() => void start('liked')}
								/>
							)}
							<List.Item
								title='新建歌单'
								testID='catalog-import-new'
								left={(p) => (
									<List.Icon
										{...p}
										icon='plus'
									/>
								)}
								onPress={() => {
									setNewList(true)
									setError('')
								}}
							/>
							{isError && (
								<Button onPress={() => void refetch()}>重新加载我的歌单</Button>
							)}
							{data
								?.filter(
									(p) =>
										(!local || p.id !== props.sourceId) &&
										p.type === 'local' &&
										!p.shareId &&
										!isLikedPlaylist(p),
								)
								.map((p) => (
									<List.Item
										key={p.id}
										title={p.title}
										description={p.itemCount + ' 首'}
										testID={'catalog-import-list-' + p.id}
										left={(iconProps) => (
											<List.Icon
												{...iconProps}
												icon='playlist-music'
											/>
										)}
										onPress={() => void start(p.id)}
									/>
								))}
						</ScrollView>
					)}
					{!!error && <Text style={{ color: colors.error }}>{error}</Text>}
					<Button
						disabled={saving}
						testID='catalog-import-cancel'
						onPress={cancel}
					>
						{progress ? '停止导入' : '取消'}
					</Button>
				</View>
			</View>
		</Modal>
	)
}

const styles = StyleSheet.create({
	backdrop: {
		flex: 1,
		justifyContent: 'center',
		alignItems: 'center',
		padding: 20,
	},
	panel: {
		width: '100%',
		maxWidth: 480,
		maxHeight: '85%',
		padding: 20,
		gap: 12,
		borderRadius: 22,
	},
})
