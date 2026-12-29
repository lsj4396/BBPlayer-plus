import assert from 'node:assert/strict'
import test from 'node:test'

import { parseRelease, releaseSchema } from '../githubRelease.ts'

const root = 'https://github.com/lsj4396/BBPlayer-plus/releases/'
const name = 'BBPlayer-plus-2.12.6-android-arm64-v8a.apk'
const url = root + 'download/v2.12.6/' + name
const apk = { name, state: 'uploaded', browser_download_url: url }

const release = {
	draft: false,
	prerelease: false,
	tag_name: 'v2.12.6',
	body: '更新日志',
	assets: [apk],
}

test('正式版匹配当前仓库和 ABI，忽略其他附件', () => {
	const info = parseRelease(releaseSchema.assert(release))

	assert.equal(info.version, '2.12.6')
	assert.equal(info.notes, '更新日志')
	assert.deepEqual(info.downloads.android, { 'arm64-v8a': url })
})

test('拒绝草稿、预发布和无效版本', () => {
	for (const override of [
		{ draft: true },
		{ prerelease: true },
		{ tag_name: 'v2.12.6-beta' },
	]) {
		assert.throws(() => releaseSchema.assert({ ...release, ...override }))
	}
})

test('不直接安装来自其他仓库、不同版本或未上传完成的文件', () => {
	for (const override of [
		{ browser_download_url: 'https://example.org/' + name },
		{ name: 'BBPlayer-plus-2.12.5-android-arm64-v8a.apk' },
		{ state: 'new' },
	]) {
		const info = parseRelease({ ...release, assets: [{ ...apk, ...override }] })

		assert.deepEqual(info.downloads.android, {})
	}
})
