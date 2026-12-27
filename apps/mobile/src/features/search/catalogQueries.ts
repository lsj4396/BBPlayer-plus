import { fetch } from 'react-native-nitro-fetch'

import { useTracedQuery } from '@/hooks/utils/useTracedQuery'
import {
	loadCharts,
	loadPopular,
	type Collection,
	type Provider,
	type Transport,
} from '@/lib/services/musicCatalog.mjs'
import { storage } from '@/utils/mmkv'

export const platforms = [
	{ id: 'qq', name: 'QQ 音乐', short: 'QQ', tone: '#008E68' },
	{ id: 'kugou', name: '酷狗音乐', short: '酷狗', tone: '#3370D3' },
	{ id: 'netease', name: '网易云音乐', short: '网易云', tone: '#CF4959' },
] as const

export const platformFor = (id?: string) =>
	platforms.find((p) => p.id === id) ?? platforms[0]

export function transport(signal: AbortSignal): Transport {
	return async (url, options) => {
		if (signal.aborted) throw Error('已取消')
		const controller = new AbortController()
		const abort = () => controller.abort()
		signal.addEventListener('abort', abort)
		const timer = setTimeout(abort, 10000)

		try {
			const response = await fetch(url, {
				headers: options.headers,
				credentials: 'omit',
				signal: controller.signal,
			})

			if (!response.ok) throw Error('平台请求失败 ' + response.status)
			const data: object = await response.json()

			return { ok: true, status: response.status, json: async () => data }
		} finally {
			clearTimeout(timer)
			signal.removeEventListener('abort', abort)
		}
	}
}

export type CatalogKind = 'chart' | 'popular'

export function useCatalog(source: Provider, kind: CatalogKind) {
	const key = `discovery:${kind}:${source}` as const

	return useTracedQuery({
		queryKey: ['discovery', kind, source, key],
		span: { name: 'music.catalog' },
		staleTime: 900000,
		retry: false,
		initialData: () => {
			try {
				// SAFETY: 缓存只包含下方写入的公开目录，不包含用户数据。
				const rows = JSON.parse(storage.getString(key) ?? 'null') as
					| Collection[]
					| null

				return Array.isArray(rows) && rows.every((row) => row?.id && row.title)
					? rows
					: undefined
			} catch {
				return undefined
			}
		},
		initialDataUpdatedAt: () => storage.getNumber(`discoveryTime:${key}`) ?? 0,
		queryFn: async ({ signal }) => {
			const load = kind === 'chart' ? loadCharts : loadPopular
			const rows = await load(transport(signal), source)

			if (!signal.aborted) {
				storage.set(key, JSON.stringify(rows))
				storage.set(`discoveryTime:${key}`, Date.now())
			}

			return rows
		},
	})
}
