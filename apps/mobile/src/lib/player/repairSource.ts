import { Orpheus } from '@bbplayer/orpheus'
import { Alert } from 'react-native'

import { bilibiliApi } from '@/lib/api/bilibili/api'
import { chartCandidates } from '@/lib/services/platformCharts'
import { trusted } from '@/lib/utils/libraryTools'
import { parseDurationString } from '@/utils/time'
import toast from '@/utils/toast'

const attempted = new Map<string, Set<string>>()
const pending = new Set<string>()

export async function repairSource(id: string) {
	if (pending.has(id)) return true
	pending.add(id)

	try {
		const t = await Orpheus.getCurrentTrack()

		if (!t?.title || t.id !== id || !t.url.startsWith('orpheus://bilibili?'))
			return false
		const failed = attempted.get(id) ?? new Set<string>()

		const choices = (
			await chartCandidates({
				title: t.title,
				artists: [t.artist ?? ''],
				duration: (t.duration ?? 0) * 1000,
				rank: 1,
				album: '',
			})
		).filter(
			({ video }) => !t.url.includes(video.bvid) && !failed.has(video.bvid),
		)

		if ((await Orpheus.getCurrentTrack())?.id !== id) return true

		if (!choices.length) {
			toast.error('原视频失效，未找到替代版本')

			return true
		}

		const good = choices.filter(({ video, score }) =>
			trusted(score, parseDurationString(video.duration), t.duration ?? 0),
		)

		const apply = async (bvid: string) => {
			// 在持久化替代映射之前验证分 P 和音频元数据。
			const pages = await bilibiliApi.getPageList({ bvid })

			if (pages.isErr() || !pages.value[0]?.cid) throw Error('替代视频不可用')

			const audio = await bilibiliApi.getAudioStream({
				bvid,
				cid: pages.value[0].cid,
				audioQuality: 30280,
				enableHiRes: false,
				enableDolby: false,
			})

			if (audio.isErr() || !audio.value.url) throw Error('替代视频无可用音频')

			if (await Orpheus.repairSource(id, bvid)) {
				failed.add(bvid)
				attempted.set(id, failed)
				toast.success('已切换音源，保留原曲信息')
			}
		}

		if (good.length === 1) await apply(good[0].video.bvid)
		else {
			const pick = (i: number) => {
				const video = choices[i].video
				Alert.alert(
					'原视频失效，选择替代版本',
					video.title + '\n' + video.author + ' · ' + video.duration,
					[
						{ text: '取消' },
						...(choices.length > 1
							? [
									{
										text: '下一个',
										onPress: () => pick((i + 1) % choices.length),
									},
								]
							: []),
						{
							text: '使用',
							onPress: () =>
								void apply(video.bvid).catch(() => toast.error('换源失败')),
						},
					],
				)
			}

			pick(0)
		}

		return true
	} finally {
		pending.delete(id)
	}
}
