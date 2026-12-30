import { session } from 'electron'
import { ResultAsync } from 'neverthrow'

import { retryRead } from '@/lib/utils/libraryTools'

// 只在主进程操作 B 站登录会话，移动端的接口与签名逻辑沿用原实现。
export const biliSession = () => session.fromPartition('persist:bilibili')
export const BILIBILI_WEB_USER_AGENT =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
export const site = 'https://www.bilibili.com/'
const cache = new Map()
export const storage = {
	getString: (key) => cache.get(key),
	set: (key, value) => cache.set(key, value),
}
const noop = () => {}
export const useAppStore = { getState: () => ({}) }
export default {
	...useAppStore,
	debug: noop,
	warning: noop,
	error: noop,
	extend: () => ({ info: noop, debug: noop, warning: noop, error: noop }),
}
export function fetch(url, options = {}) {
	if ((options.method || 'GET') === 'GET')
		return retryRead(
			(signal) => {
				// 读到响应头后仍为响应体保留超时和外部取消。
				const signals = [signal, AbortSignal.timeout(22000)]
				if (options.signal) signals.push(options.signal)
				return globalThis.fetch(url, {
					...options,
					signal: AbortSignal.any(signals),
				})
			},
			options.signal,
			10000,
		)
	const limit = AbortSignal.timeout(22000)
	return globalThis.fetch(url, {
		...options,
		signal: options.signal ? AbortSignal.any([options.signal, limit]) : limit,
	})
}
async function request({ endpoint, params, signal, payload, skipCookie }) {
	const url = new URL(endpoint, 'https://api.bilibili.com')
	if (params)
		url.search =
			typeof params === 'string'
				? params
				: new URLSearchParams(params).toString()
	const headers = { Referer: site, 'User-Agent': BILIBILI_WEB_USER_AGENT }
	if (!skipCookie || endpoint.includes('/search/')) {
		const cookies = await biliSession().cookies.get({ url: url.href })
		headers.Cookie = cookies
			.filter((c) => !skipCookie || c.name === 'buvid3' || c.name === 'buvid4')
			.map((c) => c.name + '=' + c.value)
			.join('; ')
		if (payload) {
			const csrf = cookies.find((c) => c.name === 'bili_jct')?.value
			if (!csrf) throw Error('请先登录 B 站')
			payload = { ...payload, csrf }
		}
	}
	const res = await fetch(url, {
		signal,
		headers,
		redirect: 'error',
		method: payload ? 'POST' : 'GET',
		body: payload ? new URLSearchParams(payload) : undefined,
	})
	if (!res.ok) throw Error('B 站请求失败 ' + res.status)
	const { code, message, data } = await res.json()
	if (code !== 0 && !(code === -101 && data?.wbi_img))
		throw Error('B 站错误 ' + code + (message ? ' · ' + message : ''))
	return data
}
const send = (options) =>
	ResultAsync.fromPromise(request(options), (err) => err)
export const bilibiliApiClient = { get: send, postWithCsrf: send }
