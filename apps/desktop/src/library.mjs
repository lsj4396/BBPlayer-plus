// 本地备份、单歌单和 WebDAV 返回的 JSON 采用同一套字段校验。
// oxlint-disable-next-line anti-slop/no-runtime-typeof -- 只接收 JSON 原始字符串，不能把数字或对象强制转成歌名。
const text = (value) => typeof value === 'string'

function record(value) {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- 此处是反序列化入口，先区分对象、数组和空值。
	return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const between = (value, min, max) =>
	Number.isFinite(value) && value >= min && value <= max

const optionalString = (value) => value == null || text(value)

export function validTrack(t) {
	return (
		record(t) &&
		text(t.title) &&
		text(t.bvid) &&
		/^BV[a-zA-Z0-9]{10}$/.test(t.bvid) &&
		(t.externalSong == null ||
			(text(t.externalSong.key) &&
				t.externalSong.key.startsWith('external::') &&
				text(t.externalSong.title) &&
				Array.isArray(t.externalSong.artists) &&
				t.externalSong.artists.every(text) &&
				Number.isFinite(t.externalSong.duration) &&
				t.externalSong.duration >= 0)) &&
		optionalString(t.artist) &&
		optionalString(t.cover) &&
		(t.part == null ||
			(Number.isInteger(t.part) && t.part > 0) ||
			(text(t.part) && /^(?:cid-)?[1-9]\d*$/.test(t.part))) &&
		(t.cid == null || (Number.isSafeInteger(t.cid) && t.cid > 0))
	)
}

function validQueued(t) {
	if (validTrack(t)) return true
	const song = t?.song

	return (
		!t?.bvid &&
		text(t?.title) &&
		text(song?.key) &&
		!!song.key &&
		text(song.title) &&
		Array.isArray(song.artists) &&
		song.artists.every(text)
	)
}

export function validList(list) {
	return (
		text(list?.name) &&
		Array.isArray(list.items) &&
		list.items.every(
			(t) =>
				validTrack(t) ||
				(validQueued(t) &&
					t.song.key.startsWith('external::') &&
					optionalString(t.artist) &&
					optionalString(t.cover) &&
					Number.isFinite(t.song.duration) &&
					t.song.duration >= 0),
		)
	)
}

// 队列允许尚未匹配的视频占位项，歌单还可保存外链歌曲信息，缓存和历史只接受已确定的曲目。
export function validLibrary(db) {
	return (
		db?.version === 1 &&
		(db.repairs === undefined ||
			(record(db.repairs) &&
				Object.values(db.repairs).every(
					(v) => text(v) && /^BV[a-zA-Z0-9]{10}$/.test(v),
				))) &&
		(db.shortcuts === undefined ||
			(Array.isArray(db.shortcuts) &&
				db.shortcuts.length === 3 &&
				db.shortcuts.every(text))) &&
		(db.pinned === undefined ||
			(Array.isArray(db.pinned) && db.pinned.every(text))) &&
		(db.cacheLimit === undefined ||
			(Number.isSafeInteger(db.cacheLimit) && db.cacheLimit >= 0)) &&
		(db.smartFilter === undefined ||
			(record(db.smartFilter) &&
				text(db.smartFilter.query) &&
				Number.isInteger(db.smartFilter.days) &&
				Number.isInteger(db.smartFilter.minimum))) &&
		Array.isArray(db.lists) &&
		db.lists.length > 0 &&
		db.lists.every(validList) &&
		Array.isArray(db.queue) &&
		db.queue.every(validQueued) &&
		Array.isArray(db.history) &&
		db.history.every(
			(r) =>
				validTrack(r?.t) &&
				Number.isFinite(r.date) &&
				Number.isFinite(r.seconds) &&
				r.seconds >= 0,
		) &&
		Array.isArray(db.eq) &&
		db.eq.length === 8 &&
		db.eq.every((n) => between(n, -12, 12)) &&
		(db.downloads === undefined ||
			(Array.isArray(db.downloads) && db.downloads.every(validTrack))) &&
		(db.searchHistory === undefined ||
			(Array.isArray(db.searchHistory) && db.searchHistory.every(text))) &&
		(db.mode === undefined ||
			(Number.isInteger(db.mode) && between(db.mode, 0, 3))) &&
		(db.volume === undefined || between(db.volume, 0, 1)) &&
		(db.rate === undefined || between(db.rate, 0.5, 3)) &&
		['lyrics', 'position', 'offset'].every(
			(k) => db[k] === undefined || record(db[k]),
		) &&
		['position', 'offset'].every((k) =>
			Object.values(db[k] ?? {}).every(Number.isFinite),
		) &&
		Object.values(db.lyrics ?? {}).every(
			(l) => record(l) && optionalString(l.lrc),
		)
	)
}

export function queueIndex(db) {
	return Number.isInteger(db.index) &&
		db.index >= 0 &&
		db.index < db.queue.length
		? db.index
		: 0
}
