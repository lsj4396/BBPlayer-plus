import * as FileSystem from 'expo-file-system'
import * as Sharing from 'expo-sharing'

import { diagnosticKind } from '@/lib/utils/libraryTools'
import { flushLogs } from '@/utils/log'

/**
 * 通过系统分享面板分享今日的运行日志
 * @returns 今天还没有日志文件时返回 false
 */
export async function shareTodayLogFile(): Promise<boolean> {
	await flushLogs()
	const d = new Date()
	const dateString = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`

	const file = new FileSystem.File(
		FileSystem.Paths.document,
		'logs',
		`${dateString}.log`,
	)

	if (!file.exists) return false

	const counts: Record<string, number> = {}
	const recent: { time: string; kind: string }[] = []

	for (const line of (await file.text()).split(/\r?\n/)) {
		if (!line) continue
		const kind = diagnosticKind(line)
		counts[kind] = (counts[kind] ?? 0) + 1

		if (kind !== 'other') {
			const time =
				line.match(/^(?:\d{4}-\d{2}-\d{2}T)?(\d{2}:\d{2}:\d{2})/)?.[1] ?? ''

			recent.push({ time, kind })

			if (recent.length > 200) recent.shift()
		}
	}

	const report = new FileSystem.File(
		FileSystem.Paths.cache,
		'BBPlayer-diagnostics.json',
	)

	await report.write(
		JSON.stringify({ date: dateString, counts, recent }, null, 2),
	)
	await Sharing.shareAsync(report.uri)

	return true
}
