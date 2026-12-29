import type { Span } from '@sentry/react-native'
import * as Application from 'expo-application'
import { err, ok, ResultAsync, type Result } from 'neverthrow'
import { fetch } from 'react-native-nitro-fetch'

import { traceOperationResult, traceSpan } from '@/lib/tracing'

import { parseRelease, releaseEndpoint, releaseSchema } from './githubRelease'

export interface ReleaseInfo {
	version: string
	notes: string
	listed_notes?: string[]
	url: string
	downloads?: UpdateDownloads
	forced: boolean
}

export interface UpdateDownloads {
	android?: Record<string, string>
}

const toError = (e: unknown): Error =>
	e instanceof Error ? e : new Error(String(e))

const normalizeVersion = (v?: string | null): string => {
	if (!v) return '0.0.0'

	return v.startsWith('v') ? v.slice(1) : v
}

export const compareSemver = (a: string, b: string): number => {
	const pa = normalizeVersion(a)
		.split('.')
		.map((n) => parseInt(n, 10) || 0)

	const pb = normalizeVersion(b)
		.split('.')
		.map((n) => parseInt(n, 10) || 0)

	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const ai = pa[i] ?? 0
		const bi = pb[i] ?? 0

		if (ai > bi) return 1

		if (ai < bi) return -1
	}

	return 0
}

export function fetchLatestRelease(): ResultAsync<ReleaseInfo, Error> {
	return traceOperationResult(
		{ name: 'update.check', op: 'task' },
		(span) => new ResultAsync(fetchLatestReleaseImpl(span)),
	)
}

async function fetchLatestReleaseImpl(
	span: Span,
): Promise<Result<ReleaseInfo, Error>> {
	try {
		const res = await traceSpan(
			span,
			{ name: 'GET releases/latest', op: 'http.client' },
			() =>
				fetch(releaseEndpoint, {
					cache: 'no-store',
					headers: {
						Accept: 'application/vnd.github+json',
						'User-Agent': 'BBPlayer-plus',
					},
				}),
		)

		if (!res.ok) {
			return err(new Error(`拉取更新信息: ${res.status} ${res.statusText}`))
		}

		return ok(parseRelease(releaseSchema.assert(await res.json())))
	} catch (e) {
		return err(toError(e))
	}
}

/**
 * 检查是否有新版本
 * @returns 如果没有新的版本，返回的 update 为 null
 */
export async function checkForAppUpdate(): Promise<
	Result<
		{ update: ReleaseInfo | null; currentVersion: string; latest: ReleaseInfo },
		Error
	>
> {
	const currentVersion = normalizeVersion(
		Application.nativeApplicationVersion ?? '0.0.0',
	)

	const latest = await fetchLatestRelease()

	if (latest.isErr()) return err(latest.error)
	const info = latest.value

	if (compareSemver(info.version, currentVersion) <= 0) {
		return ok({ update: null, currentVersion, latest: info })
	}

	return ok({ update: info, currentVersion, latest: info })
}
