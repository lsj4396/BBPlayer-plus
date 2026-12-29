import { type } from 'arktype'

const repo = 'lsj4396/BBPlayer-plus'

export const releaseEndpoint =
	'https://api.github.com/repos/' + repo + '/releases/latest'

export const releaseSchema = type({
	tag_name: /^v?\d+\.\d+\.\d+$/,
	draft: 'false',
	prerelease: 'false',
	body: 'string | null',
	assets: type({
		name: 'string',
		state: 'string',
		browser_download_url: 'string',
	}).array(),
})

export function parseRelease({
	tag_name: tag,
	assets,
	body,
}: typeof releaseSchema.infer) {
	const version = tag.replace(/^v/, '')
	const root = 'https://github.com/' + repo + '/releases/'
	const android: Record<string, string> = {}

	for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'universal']) {
		const name = 'BBPlayer-plus-' + version + '-android-' + abi + '.apk'
		const link = root + 'download/' + tag + '/' + name

		if (
			assets.some((item) => {
				return (
					item?.name === name &&
					item.state === 'uploaded' &&
					item.browser_download_url === link
				)
			})
		)
			android[abi] = link
	}

	return {
		version,
		notes: body || '暂无更新日志',
		forced: false,
		url: root + 'tag/' + tag,
		downloads: { android },
	}
}
