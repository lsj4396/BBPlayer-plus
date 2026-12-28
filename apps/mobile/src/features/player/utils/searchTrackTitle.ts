import { router } from 'expo-router'

export function searchTrackTitle(title: string) {
	const query = title.trim()

	if (!query) return

	router.push({
		pathname: '/playlist/remote/search-result/global/[query]',
		params: { query, source: 'all' },
	})
}
