import type { Track } from '@/types/core/media'

// 外链歌曲以 local 形式保存，播放时才解析音源，不依赖 B 站视频元数据。
export function isPlayableTrack(track: {
	source: Track['source']
	bilibiliMetadata?: { videoIsValid: boolean } | null
}) {
	return (
		track.source !== 'bilibili' ||
		(track.bilibiliMetadata?.videoIsValid ?? false)
	)
}
