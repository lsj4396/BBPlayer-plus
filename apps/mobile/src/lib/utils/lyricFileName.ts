import sha256 from 'crypto-js/sha256.js'

// 外链键含 JSON、路径分隔符和任意长度的文本。与 Android 导出端使用同一 UTF-8 摘要。
export function lyricFileName(key: string) {
	if (key.startsWith('external::'))
		return 'external-' + sha256(key).toString() + '.json'

	return key.replaceAll('::', '--') + '.json'
}
