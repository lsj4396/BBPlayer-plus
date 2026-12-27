// 按当前页面顺序去重，选中的曲目优先保留其展示信息。
export function listQueue<T>(
	items: readonly T[],
	selected: T,
	key: (item: T) => string,
) {
	const rows = new Map<string, T>()

	for (const item of items) if (!rows.has(key(item))) rows.set(key(item), item)

	if (!rows.has(key(selected))) return []
	rows.set(key(selected), selected)

	return Array.from(rows.values())
}

export function nextQueue<T>(
	items: readonly T[],
	index: number,
	item: T,
	key: (item: T) => string,
) {
	const current = items[index]

	if (current && key(current) === key(item)) return { queue: [...items], index }
	const queue = items.filter((row) => key(row) !== key(item))
	const position = current ? queue.indexOf(current) : -1
	queue.splice(position + 1, 0, item)

	return { queue, index: Math.max(position, 0) }
}
