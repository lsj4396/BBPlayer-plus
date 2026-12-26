// 视频只提供播放来源。原曲名里的括号、版本标记等都属于歌名。
export function importTitle(song: string, video: string) {
	const videoTitle = video.replace(/<\/?em\b[^>]*>/gi, '').trim()

	return { title: song.trim() || videoTitle, videoTitle }
}
