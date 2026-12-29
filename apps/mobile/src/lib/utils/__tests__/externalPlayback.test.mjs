import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { externalSongKey } from '../importSelection.ts'
import { isPlayableTrack } from '../isPlayableTrack.ts'
import { lyricFileName } from '../lyricFileName.ts'

test('外链歌词文件名可跨平台读写，兼容原 B 站缓存', (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'bbplayer-lyrics-'))

	t.after(() => rmSync(dir, { recursive: true, force: true }))

	const key = externalSongKey({
		title: '一见如故',
		artists: ['许嵩'],
		album: '安泊猜想',
		duration: 262000,
	})

	const keys = [key, key + '?#/[]%'.repeat(200), key + '其他版本']

	assert.equal(new Set(keys.map(lyricFileName)).size, keys.length)
	assert.equal(lyricFileName('bilibili::BV123::2'), 'bilibili--BV123--2.json')

	for (const id of keys) {
		const name = lyricFileName(id)

		assert.equal(
			name,
			'external-' +
				createHash('sha256').update(id, 'utf8').digest('hex') +
				'.json',
		)
		assert.match(name, /^external-[a-f0-9]{64}\.json$/)
		writeFileSync(join(dir, name), JSON.stringify({ id, lrc: 'test' }))
		assert.equal(
			JSON.parse(readFileSync(join(dir, lyricFileName(id)), 'utf8')).id,
			id,
		)
	}
})

test('常听混排保留本地及外链歌曲，跳过无效或缺元数据的视频', () => {
	const tracks = [
		{ source: 'local', uniqueKey: 'external::[]' },
		{ source: 'bilibili', bilibiliMetadata: { videoIsValid: true } },
		{ source: 'local', uniqueKey: 'local::1' },
		{ source: 'bilibili', bilibiliMetadata: { videoIsValid: false } },
		{ source: 'bilibili' },
	]

	assert.deepEqual(tracks.filter(isPlayableTrack), tracks.slice(0, 3))
})
