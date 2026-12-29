import { DownloadState, Orpheus } from '@bbplayer/orpheus'
import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { Icon, useTheme } from 'react-native-paper'

import useCurrentTrack from '@/hooks/player/useCurrentTrack'
import {
	playlistKeys,
	usePlaylistsContainingTrack,
} from '@/hooks/queries/db/playlist'
import {
	orpheusQueryKeys,
	useBatchDownloadStatus,
} from '@/hooks/queries/orpheus'
import { queryClient } from '@/lib/config/queryClient'
import { playlistFacade } from '@/lib/facades/playlist'
import { syncFacade } from '@/lib/facades/syncBilibiliPlaylist'
import { playlistService } from '@/lib/services/playlistService'
import { isPlayableTrack } from '@/lib/utils/isPlayableTrack'
import { isLikedPlaylist } from '@/lib/utils/likedPlaylist'
import { listQueue } from '@/lib/utils/listQueue'
import type { Track } from '@/types/core/media'
import { addToQueue, getInternalPlayUri, hasLocalAudio } from '@/utils/player'
import toast from '@/utils/toast'

export function NotificationHeart() {
	const track = useCurrentTrack()
	const liked = useLiked(track?.uniqueKey)
	useEffect(() => {
		Orpheus.setNotificationHeart(track?.uniqueKey ?? null, liked)

		const sub = Orpheus.addListener('onNotificationHeart', ({ id }) => {
			if (track && track.uniqueKey === id) void runQuick(track, 'heart')
		})

		return () => sub.remove()
	}, [track, liked])

	return null
}

let selectionId = 0

export async function playFromList(tracks: readonly Track[], selected: Track) {
	const id = ++selectionId

	const playable = tracks.filter(isPlayableTrack)

	const queue = listQueue(playable, selected, (t) => t.uniqueKey)

	if (!queue.length) return toast.error('当前歌曲不可播放')

	if (selected.source === 'bilibili' && selected.artist) {
		const res = await syncFacade.addTrackToLocal(selected)

		if (res.isErr()) return toast.error('歌曲信息保存失败')
	}

	if (id !== selectionId) return
	await addToQueue({
		tracks: queue,
		clearQueue: true,
		playNext: false,
		playNow: true,
		startFromKey: selected.uniqueKey,
	})
}

let creating: Promise<number> | undefined

async function findLiked() {
	const result = await playlistService.getAllPlaylists()

	if (result.isErr()) throw result.error

	const list = result.value.find(isLikedPlaylist)

	if (list) return list.id

	const created = await playlistService.createPlaylist({
		title: '我喜欢',
		type: 'local',
	})

	if (created.isErr()) throw created.error

	return created.value.id
}

export type QuickAction = 'heart' | 'next' | 'download'

const pending = new Set<string>()

export async function runQuick(track: Track, action: QuickAction) {
	const id = track.uniqueKey
	const lock = id + action

	if (pending.has(lock)) return
	pending.add(lock)

	try {
		if (action === 'heart') {
			creating ??= findLiked().finally(() => {
				creating = undefined
			})
			const pid = await creating

			const contained =
				await playlistService.getLocalPlaylistsContainingTrackByUniqueKey(id)

			if (contained.isErr()) throw contained.error
			const remove = contained.value.some((p) => p.id === pid)

			const res =
				track.source === 'local'
					? await (remove
							? playlistService.batchRemoveTracksFromLocalPlaylist(pid, [
									track.id,
								])
							: playlistService.addManyTracksToLocalPlaylist(pid, [track.id]))
					: await playlistFacade.updateTrackLocalPlaylists({
							trackPayload: track,
							artistPayload: track.artist,
							toAddPlaylistIds: remove ? [] : [pid],
							toRemovePlaylistIds: remove ? [pid] : [],
						})

			if (res.isErr()) throw res.error
			await Promise.all(
				[
					playlistKeys.playlistsContainingTrack(id),
					playlistKeys.playlistContents(pid),
					playlistKeys.playlistMetadata(pid),
					playlistKeys.playlistLists(),
					['db', 'playlists', 'searchTracksInPlaylist', pid],
				].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
			)
			toast.success(remove ? '已取消收藏' : '已加入我喜欢')

			return
		}

		if (track.source === 'bilibili' && track.artist) {
			const saved = await syncFacade.addTrackToLocal(track)

			if (saved.isErr()) throw saved.error
		}

		if (action === 'next') {
			const added = await addToQueue({
				tracks: [track],
				playNow: false,
				playNext: true,
				clearQueue: false,
			})

			if (added) toast.success('已安排下一首播放')

			return
		}

		if (hasLocalAudio(track)) return toast.success('已在本地')
		const url = getInternalPlayUri(track)

		if (!url) throw Error('没有可用的下载地址')
		const state = (await Orpheus.getDownloadStatusByIds([id]))[id]

		if (state === DownloadState.COMPLETED) return toast.success('已下载')

		if (isBusy(state)) return toast.success('下载任务已存在')
		await Orpheus.downloadTrack({
			id,
			url,
			title: track.title,
			artist: track.artist?.name,
			artwork: track.coverUrl ?? undefined,
			duration: track.duration,
		})
		await queryClient.invalidateQueries({
			queryKey: orpheusQueryKeys.batchDownloadStatus([id]),
		})
		toast.success('已加入下载队列')
	} catch (e) {
		toast.error(e instanceof Error ? e.message : '操作失败，请重试')
		throw e
	} finally {
		pending.delete(lock)
	}
}

function isBusy(state?: DownloadState) {
	return (
		state === DownloadState.DOWNLOADING ||
		state === DownloadState.QUEUED ||
		state === DownloadState.RESTARTING ||
		state === DownloadState.REMOVING
	)
}

export function useLiked(uniqueKey?: string) {
	const { data } = usePlaylistsContainingTrack(uniqueKey)

	return data?.some(isLikedPlaylist) ?? false
}

export default function QuickActions({
	track,
	player = false,
	resolve,
	completed = false,
}: {
	track?: Track
	player?: boolean
	resolve?: (action: QuickAction) => void
	completed?: boolean
}) {
	const id = track?.uniqueKey
	const { colors } = useTheme()
	const liked = useLiked(id)
	const { data } = useBatchDownloadStatus(id ? [id] : [])

	const [working, setWorking] = useState('')
	const [failed, setFailed] = useState('')
	const state = id ? data?.[id] : undefined

	const done =
		completed || hasLocalAudio(track) || state === DownloadState.COMPLETED

	const busy = isBusy(state) || working === id + 'download'
	const error = state === DownloadState.FAILED || failed === id

	const control = (
		action: QuickAction,
		icon: string,
		label: string,
		color: string,
		disabled = false,
	) => (
		<Pressable
			accessibilityRole='button'
			accessibilityLabel={label}
			accessibilityState={{
				disabled,
				selected: action === 'heart' ? liked : undefined,
			}}
			style={{
				width: player ? 42 : 34,
				height: 44,
				alignItems: 'center',
				justifyContent: 'center',
			}}
			onPress={(e) => {
				e.stopPropagation()

				if (disabled) return

				if (!track) return resolve?.(action)
				setWorking(id + action)
				void runQuick(track, action)
					.then(() => {
						if (action === 'download') setFailed('')
					})
					.catch(() => {
						if (action === 'download') setFailed(track.uniqueKey)
					})
					.finally(() => setWorking(''))
			}}
		>
			<Icon
				source={icon}
				size={player ? 23 : 19}
				color={color}
			/>
		</Pressable>
	)

	return (
		<View style={{ flexDirection: 'row', alignItems: 'center' }}>
			{control(
				'heart',
				liked ? 'heart' : 'heart-outline',
				liked ? '取消收藏' : '添加到我喜欢',
				liked ? colors.error : colors.onSurfaceVariant,
			)}
			{!player &&
				control('next', 'playlist-play', '下一首播放', colors.onSurfaceVariant)}
			{control(
				'download',
				done
					? 'check-circle-outline'
					: busy
						? 'progress-download'
						: error
							? 'alert-circle-outline'
							: 'download-outline',
				done
					? '已下载'
					: busy
						? '下载中'
						: error
							? '下载失败，点击重试'
							: '下载',
				done || busy
					? colors.primary
					: error
						? colors.error
						: colors.onSurfaceVariant,
				done || busy,
			)}
		</View>
	)
}
