import type { GenericTrack } from '@/types/external_playlist'

export type Provider = 'qq' | 'kugou' | 'netease'

export interface Collection {
	id: string
	title: string
	cover: string
	author: string
	count: number
	views: number
	date?: string
}

export interface CatalogTrack extends GenericTrack {
	key: string
	source: 'qqmusic' | 'kugou' | 'netease'
}

export interface CatalogPage {
	items: CatalogTrack[]
	total: number
	more: boolean
	date?: string
}

export type Transport = (
	url: string,
	options: { headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json: () => Promise<object> }>

export function loadCharts(
	fetch: Transport,
	source: Provider,
): Promise<Collection[]>
export function loadPopular(
	fetch: Transport,
	source: Provider,
): Promise<Collection[]>
export function searchPlaylists(
	fetch: Transport,
	source: Provider,
	query: string,
	page: number,
): Promise<{ items: Collection[]; more: boolean }>
export function loadPlaylist(
	fetch: Transport,
	source: Provider,
	id: string,
	page: number,
): Promise<CatalogPage>
export function loadChartTracks(
	fetch: Transport,
	source: Provider,
	id: string,
	page: number,
): Promise<CatalogPage>
export function imageUrl(value?: string): string

export function completeExternalPlaylist<
	T extends { playlist: { trackCount: number }; tracks: GenericTrack[] },
>(
	fetch: Transport,
	source: 'qq' | 'netease',
	id: string,
	original: T,
): Promise<{ playlist: T['playlist']; tracks: GenericTrack[] }>
