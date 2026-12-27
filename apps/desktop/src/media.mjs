import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'

// 仅向播放器暴露媒体头，CDN 的 Cookie、跨域策略及重复的 CORS 头均不转发。
const mediaHeaders = {
	'Access-Control-Allow-Origin': '*',
	'Content-Type': 'audio/mp4',
	'Cache-Control': 'no-store',
}

function bounds(range, size) {
	const match = /^bytes=(\d*)-(\d*)$/i.exec(range)

	if (!match || (!match[1] && !match[2])) return

	const start = match[1]
		? Number(match[1])
		: Math.max(size - Number(match[2]), 0)

	const end =
		match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1

	if (Number.isSafeInteger(start) && start <= end) return { start, end }
}

// 部分线路忽略 Range。逐块截取所需区间，避免整首读入内存或写入离线缓存。
function sliceStream(body, start, end) {
	let offset = 0

	return body.pipeThrough(
		new TransformStream({
			transform(chunk, controller) {
				const next = offset + chunk.byteLength

				if (next > start)
					controller.enqueue(
						chunk.subarray(Math.max(0, start - offset), end + 1 - offset),
					)
				offset = next

				if (offset > end) controller.terminate()
			},
			flush(controller) {
				if (offset <= end) controller.error(Error('音频流提前结束'))
			},
		}),
	)
}

async function localMedia(file, range, signal) {
	let size

	try {
		size = (await stat(file)).size
	} catch (error) {
		return new Response(null, {
			status: error.code === 'ENOENT' ? 404 : 500,
			headers: mediaHeaders,
		})
	}

	if (!size) return new Response(null, { status: 404, headers: mediaHeaders })
	const span = range ? bounds(range, size) : { start: 0, end: size - 1 }
	const headers = new Headers(mediaHeaders)
	headers.set('Accept-Ranges', 'bytes')

	if (!span) {
		headers.set('Content-Range', 'bytes */' + size)

		return new Response(null, { status: 416, headers })
	}

	const { start, end } = span
	headers.set('Content-Length', String(end - start + 1))

	if (range)
		headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
	const body = Readable.toWeb(createReadStream(file, { start, end, signal }))

	return new Response(body, { status: range ? 206 : 200, headers })
}

function relay(res, range) {
	if (
		!res.body ||
		![200, 206].includes(res.status) ||
		/^(text\/|application\/(?:json|xml))/i.test(
			res.headers.get('content-type') ?? '',
		)
	)
		return
	const length = Number(res.headers.get('content-length'))

	const partial = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(
		res.headers.get('content-range'),
	)

	const size = res.status === 206 ? Number(partial?.[3]) : length

	if (!Number.isSafeInteger(size) || size < 1) {
		if (
			res.status === 200 &&
			!res.headers.has('content-length') &&
			(!range || range === 'bytes=0-')
		)
			return new Response(res.body, { headers: mediaHeaders })

		return
	}

	const headers = new Headers(mediaHeaders)
	headers.set('Accept-Ranges', 'bytes')
	const span = range ? bounds(range, size) : { start: 0, end: size - 1 }

	if (!span) {
		void res.body.cancel().catch(() => {})
		headers.set('Content-Range', 'bytes */' + size)

		return new Response(null, { status: 416, headers })
	}

	const { start, end } = span
	let body = res.body

	if (res.status === 206) {
		if (
			!partial ||
			Number(partial[1]) !== start ||
			Number(partial[2]) !== end ||
			(length && length !== end - start + 1)
		)
			return
	} else if (start || end !== size - 1) {
		body = sliceStream(body, start, end)
	}

	headers.set('Content-Length', String(end - start + 1))

	if (range)
		headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)

	return new Response(body, { status: range ? 206 : 200, headers })
}

export async function serveMedia(request, item, fetcher, headers) {
	if (!item) return new Response(null, { status: 404 })
	const range = request.headers.get('range')

	if (request.signal.aborted) return new Response(null, { status: 499 })

	if (item.file) return localMedia(item.file, range, request.signal)

	for (const url of item.urls) {
		for (const requested of range ? [range, null] : [null]) {
			if (request.signal.aborted) return new Response(null, { status: 499 })

			try {
				const sent = { ...headers, 'Accept-Encoding': 'identity' }

				if (requested) sent.Range = requested

				const res = await fetcher(url, {
					headers: sent,
					credentials: 'omit',
					redirect: 'error',
					signal: request.signal,
				})

				const response = relay(res, range)

				if (response) return response
				await res.body?.cancel().catch(() => {})
			} catch {
				// 地址含临时签名，失败时不记录 URL。
			}
		}
	}

	return new Response(null, {
		status: request.signal.aborted ? 499 : 502,
		headers: mediaHeaders,
	})
}
