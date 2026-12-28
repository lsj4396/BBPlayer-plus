import type { CatalogPage, CatalogTrack } from './musicCatalog.mjs'

export function prepareCatalogImport<T>(options: {
	readPage: (page: number) => Promise<CatalogPage>
	query: string
	match: (
		song: CatalogTrack & { rank: number },
	) => Promise<{ bvid: string; value: T } | undefined>
	active: () => boolean
	progress: (text: string) => void
}): Promise<{ tracks: T[]; total: number } | undefined>
