export const parseExternalPlaylistInfo = (
	text: string,
): { id: string; source: 'netease' | 'qq' } | null => {
	// 分享文案中可能带有昵称、uid 和其它链接，只在同一条歌单链接中取 ID。
	const links = text.matchAll(
		/(?:^|[^\w.-])((?:[\w-]+\.)*(?:music\.163\.com|qq\.com))\/([^\s"'<>]+)/gi,
	)

	for (const [, host, path] of links) {
		if (!host || !path) continue

		const netease = host.toLowerCase().endsWith('music.163.com')

		const playlist = netease
			? /(?:^|\/)playlist(?:\/|\?|$)/i
			: /(?:^|\/)(?:playlist|taoge|playsquare|songlist|playlist_detail)(?:\.html)?(?:\/|\?|$)/i

		if (!playlist.test(path)) continue

		const id =
			/(?:^|\/)(?:playlist|taoge|playsquare|songlist)\/(\d+)(?![\w])/i.exec(
				path,
			)?.[1] ?? /[?&](?:id|disstid|playlistid)=(\d+)(?![\w])/i.exec(path)?.[1]

		if (id) return { id, source: netease ? 'netease' : 'qq' }
	}

	return null
}
