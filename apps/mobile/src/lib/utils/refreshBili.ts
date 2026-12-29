import { toast } from 'sonner-native'

export async function refreshBili(
	refetch: (options: {
		cancelRefetch: boolean
		throwOnError: boolean
	}) => Promise<{ isSuccess: boolean }>,
	setRefreshing: (value: boolean) => void,
) {
	setRefreshing(true)

	try {
		await refetch({ cancelRefetch: true, throwOnError: true })
		toast.success('已同步 B 站最新数据')
	} catch {
		toast.error('同步失败，已保留原数据，请检查网络和登录状态')
	} finally {
		setRefreshing(false)
	}
}

export function uniqueItems<T extends { id: number | string }>(items: T[]) {
	return [...new Map(items.map((item) => [item.id, item])).values()]
}
