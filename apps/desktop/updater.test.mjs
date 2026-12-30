import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { releaseInfo, updater } from './src/updater.mjs'

const name = 'BBPlayer-plus-2.14.0-win-x64-setup.exe'

const asset = {
	name,
	size: 4,
	browser_download_url:
		'https://github.com/lsj4396/BBPlayer-plus/releases/download/v2.14.0/' +
		name,
	digest: 'sha256:' + createHash('sha256').update('test').digest('hex'),
}

const release = { tag_name: 'v2.14.0', body: '新版', assets: [asset] }

test('仅接受本仓库正式版和精确匹配的安装包', () => {
	for (const v of ['2.14.0', '3.0.0'])
		assert.equal(releaseInfo(release, v), null)

	for (const patch of [
		{ draft: true },
		{ prerelease: true },
		{ tag_name: 'v2.14.0-beta' },
		{ assets: [] },
		{ assets: [{ ...asset, digest: null }] },
		{ assets: [{ ...asset, browser_download_url: 'https://example.org' }] },
	])
		assert.throws(() => releaseInfo({ ...release, ...patch }, '2.9.0'))
})

test('进度、下载失败清理、重试与安装前复核', async (t) => {
	const folder = await mkdtemp(join(tmpdir(), 'bb-update-'))
	t.after(() => rm(folder, { recursive: true, force: true }))

	let content = 'test',
		installed

	const progress = []

	const run = updater(
		'2.9.0',
		folder,
		async (url) =>
			url === asset.browser_download_url
				? new Response(content)
				: Response.json(release),
		(p) => progress.push(p),
		(file) => {
			installed = file
		},
	)

	await assert.rejects(run('install'))
	const check = run('check')
	await assert.rejects(run('check'), /稍候/)
	assert.equal((await check).notes, '新版')

	for (content of ['short', 'bad', 'fake']) {
		await assert.rejects(run('download'))
		assert.deepEqual(await readdir(folder), [])
	}

	content = 'test'
	await run('download')
	assert.equal(progress.at(-1), 100)
	await writeFile(join(folder, name), 'fake')
	await assert.rejects(run('install'), /校验失败/)
	assert.equal(installed, undefined)
	await run('download')
	await run('install')
	assert.equal(installed, join(folder, name))
})

test('网络超时、限流和重试后已是最新', async () => {
	let n = 0

	const run = updater('2.14.0', '', async () => {
		if (++n === 1) throw new DOMException('timeout', 'TimeoutError')

		if (n === 2) return new Response(null, { status: 403 })

		return Response.json(release)
	})

	await assert.rejects(run('check'), /超时/)
	await assert.rejects(run('check'), /403/)
	assert.equal(await run('check'), null)
})
