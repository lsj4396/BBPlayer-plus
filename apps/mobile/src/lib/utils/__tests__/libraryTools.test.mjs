import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
	smartTracks,
	unavailable,
	trusted,
	diagnosticKind,
	retryRead,
} from '../libraryTools.ts'

test('智能歌单跨列表去重并按时间窗计数，筛选歌手', () => {
	const day = 86400000

	const library = ['a', 'b', 'a', 'c'].map((id, i) => ({
		id,
		track: id,
		added: i === 2 ? 99 * day : 0,
		text: id + ' Artist',
	}))

	const history = [
		['a', 90],
		['a', 99],
		['b', 5],
	].map(([id, date]) => ({ id, date: date * day }))

	const list = (mode, q = 'artist') =>
		smartTracks(library, history, mode, 30, 2, q, 100 * day).map((r) => r.track)

	assert.deepEqual(list(0), ['a'])
	assert.deepEqual(list(1), ['c'])
	assert.deepEqual(list(2), ['a'])
	assert.deepEqual(list(3), ['b'])
	assert.deepEqual(list(2, 'unknown'), [])
})

test('仅确认失效才修复，版本差异和登录失败不自动替换', () => {
	assert.ok(unavailable('Bilibili API Error: code=62002 msg=不可见'))
	assert.ok(!unavailable('Bilibili API Error: code=-101'))
	assert.ok(!unavailable('HTTP 404'))
	assert.ok(!trusted(102, 230, 210))
	assert.ok(!trusted(0, 210, 210))
})

test('日志分类不透传凭据和路径', () => {
	assert.equal(diagnosticKind('HTTP 403 Cookie=secret /home/user'), 'network')
})

test('临时错误重试一次并尊重取消', async () => {
	let n = 0

	const response = await retryRead(async () => ({
		status: ++n === 1 ? 503 : 200,
	}))

	assert.equal(response.status, 200)
	assert.equal(n, 2)
	const controller = new AbortController()
	controller.abort()
	await assert.rejects(
		retryRead(async () => ({ status: ++n }), controller.signal),
	)
	assert.equal(n, 2)
})

test('超时只重试一次并报告原因', async () => {
	let n = 0
	await assert.rejects(
		retryRead(
			(signal) =>
				new Promise((_, reject) => {
					n++
					signal.addEventListener('abort', () => reject(Error('abort')))
				}),
			null,
			5,
		),
		/请求超时/,
	)
	assert.equal(n, 2)
})
