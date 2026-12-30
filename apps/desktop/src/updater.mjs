import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const repo = 'lsj4396/BBPlayer-plus'
const tag = /^v(\d{1,5}\.\d{1,2}\.\d{1,2})$/

const code = (version) =>
	version.split('.').reduce((n, x) => n * 100 + Number(x), 0)

export function releaseInfo(data, current) {
	const version = tag.exec(data?.tag_name)?.[1]

	if (!version || data.draft || data.prerelease)
		throw Error('无法识别正式版本，请稍后重试')

	if (code(version) <= code(current)) return null
	const name = 'BBPlayer-plus-' + version + '-win-x64-setup.exe'
	const asset = data.assets?.find((a) => a.name === name)

	const url =
		'https://github.com/' + repo + '/releases/download/v' + version + '/' + name

	if (
		asset?.browser_download_url !== url ||
		!Number.isSafeInteger(asset.size) ||
		asset.size <= 0 ||
		!/^sha256:[a-f0-9]{64}$/.test(asset.digest)
	)
		throw Error('v' + version + ' 缺少可校验的 Windows x64 安装包，请稍后重试')

	return {
		version,
		name,
		url,
		size: asset.size,
		digest: asset.digest,
		notes: String(data.body || '此版本未提供更新说明。'),
	}
}

async function verify(file, release) {
	const hash = createHash('sha256')

	for await (const chunk of createReadStream(file)) hash.update(chunk)

	if ('sha256:' + hash.digest('hex') !== release.digest)
		throw Error('安装包校验失败，请重新下载')
}

export function updater(current, folder, request, notify, launch) {
	let release, ready, busy

	async function run(action) {
		if (busy) throw Error('正在更新，请稍候')
		busy = true

		try {
			if (action === 'check') {
				ready = release = null

				const response = await request(
					'https://api.github.com/repos/' + repo + '/releases/latest',
					{ signal: AbortSignal.timeout(20000), cache: 'no-store' },
				)

				if (!response.ok)
					throw Error(
						'检查失败，GitHub 返回 ' + response.status + '，请稍后重试',
					)
				release = releaseInfo(await response.json(), current)

				return (
					release && {
						version: release.version,
						notes: release.notes,
						size: release.size,
					}
				)
			}

			if (!release) throw Error('请先检查更新')
			const file = join(folder, release.name)

			if (action === 'install' && ready) {
				await verify(file, release)

				return await launch(file)
			}

			if (action !== 'download') throw Error('请先下载安装包')
			ready = false
			const part = file + '.part'
			await mkdir(folder, { recursive: true })

			try {
				const response = await request(release.url, {
					signal: AbortSignal.timeout(900000),
				})

				if (!response.ok || !response.body)
					throw Error('下载失败，GitHub 返回 ' + response.status)

				let bytes = 0,
					last = -1

				await pipeline(
					response.body,
					async function* (chunks) {
						for await (const chunk of chunks) {
							bytes += chunk.length

							if (bytes > release.size) throw Error('安装包大小异常')
							const percent = Math.floor((bytes * 100) / release.size)

							if (percent !== last) notify(percent)
							last = percent
							yield chunk
						}
					},
					createWriteStream(part, { flags: 'wx' }),
				)

				if (bytes !== release.size) throw Error('下载不完整，请重试')
				await verify(part, release)
				await rename(part, file)
				ready = true
			} finally {
				await rm(part, { force: true }).catch(() => {})
			}
		} catch (error) {
			if (error.code === 'ENOSPC')
				throw Error('磁盘空间不足，请清理后重试', { cause: error })

			if (error.name === 'TimeoutError' || error.name === 'AbortError')
				throw Error('请求超时，请检查网络后重试', { cause: error })

			if (error.message?.match(/[\u4e00-\u9fff]/)) throw error
			throw Error(
				action === 'install'
					? '安装程序无法启动，请重新下载或检查文件权限'
					: '更新失败，请检查网络、GitHub 连接和目录写入权限后重试',
				{ cause: error },
			)
		} finally {
			busy = false
		}
	}

	return run
}
