export const smartNames = [
	'最近添加',
	'从未播放',
	'最近常听',
	'较久未听',
] as const

export function smartTracks<T>(
	library: { track: T; id: string; added: number; text: string }[],
	history: { id: string; date: number; count?: number }[],
	mode: number,
	days: number,
	minimum: number,
	query: string,
	now = Date.now(),
) {
	const cutoff = now - days * 86400000
	const stats = new Map<string, { last: number; count: number }>()

	for (const item of history) {
		const row = stats.get(item.id) ?? { last: 0, count: 0 }
		row.last = Math.max(row.last, item.date)

		if (item.date >= cutoff) row.count += item.count ?? 1
		stats.set(item.id, row)
	}

	const seen = new Set<string>()

	return library
		.sort((a, b) => b.added - a.added)
		.flatMap((item) => {
			if (
				seen.has(item.id) ||
				!item.text.toLowerCase().includes(query.trim().toLowerCase())
			)
				return []
			seen.add(item.id)
			const { last, count } = stats.get(item.id) ?? { last: 0, count: 0 }

			const matches = [
				item.added >= cutoff,
				!last,
				count >= minimum,
				last > 0 && last < cutoff,
			]

			return matches[mode]
				? [{ track: item.track, playCount: count, last }]
				: []
		})
		.sort((a, b) =>
			mode === 2
				? b.playCount - a.playCount || b.last - a.last
				: mode === 3
					? a.last - b.last
					: 0,
		)
}

export function unavailable(message: string) {
	return /(?:B 站错误 |Bilibili API Error: code=)(?:-404|62002)\b|所选分 P 已不存在/.test(
		message,
	)
}

export function trusted(score: number, seconds: number, expected: number) {
	return score >= 95 && expected > 0 && Math.abs(seconds - expected) <= 5
}

// 只导出固定类别和统计量，不透传原始日志、标识、路径或请求参数。
export function diagnosticKind(line: string) {
	if (/timed? ?out|超时/i.test(line)) return 'timeout'

	if (unavailable(line)) return 'unavailable'

	if (/重复返回|榜期/.test(line)) return 'pagination'

	if (/network|fetch|网络|HTTP/i.test(line)) return 'network'

	if (/playback|player|播放/i.test(line)) return 'player'

	if (/cache|缓存/i.test(line)) return 'cache'

	if (/error|失败/i.test(line)) return 'error'

	if (/warn/i.test(line)) return 'warning'

	return 'other'
}

export async function retryRead<T extends { status: number }>(
	request: (signal: AbortSignal) => Promise<T>,
	outer?: AbortSignal | null,
	timeout = 15000,
) {
	for (let attempt = 0; ; attempt++) {
		const controller = new AbortController()
		const cancel = () => controller.abort()

		if (outer?.aborted) throw outer.reason ?? Error('请求被取消')
		outer?.addEventListener('abort', cancel)
		const timer = setTimeout(cancel, timeout)

		try {
			const res = await request(controller.signal)

			if (attempt || ![408, 502, 503, 504].includes(res.status)) return res
		} catch (error) {
			if (outer?.aborted) throw error

			if (attempt) {
				if (controller.signal.aborted)
					throw Error('请求超时，重试后仍无法连接', { cause: error })
				throw error
			}
		} finally {
			clearTimeout(timer)
			outer?.removeEventListener('abort', cancel)
		}

		await new Promise((resolve) => setTimeout(resolve, 250))
	}
}
