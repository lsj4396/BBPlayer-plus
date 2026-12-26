import { open, copyFile } from 'node:fs/promises'

import { fetch } from './bridge'
function num(n) {
	const buf = Buffer.alloc(4)
	buf.writeUInt32BE(n)
	return buf
}
function box(type, ...parts) {
	const body = Buffer.concat(parts)
	return Buffer.concat([
		num(body.length + 8),
		Buffer.from(type, 'latin1'),
		body,
	])
}
function field(name, value, type = 1) {
	return box(name, box('data', num(type), num(0), Buffer.from(value)))
}
async function metadata(t, lyrics) {
	const fields = [field('©nam', t.title), field('©ART', t.artist || '')]
	if (t.album) fields.push(field('©alb', t.album))
	if (lyrics) fields.push(field('©lyr', lyrics))
	try {
		const u = new URL(t.cover)
		if (
			u.protocol === 'https:' &&
			/\.(hdslb\.com|music\.126\.net|gtimg\.cn)$/.test(u.hostname)
		) {
			const response = await fetch(u, { redirect: 'error' })
			const image = Buffer.from(await response.arrayBuffer())
			if (image.length < 8388608 && (image[0] === 255 || image[0] === 137))
				fields.push(field('covr', image, image[0] === 255 ? 13 : 14))
		}
	} catch {
		/* 无封面时仍然导出音频 */
	}
	const handler = box(
		'hdlr',
		Buffer.alloc(8),
		Buffer.from('mdirappl'),
		Buffer.alloc(9),
	)
	return box('udta', box('meta', num(0), handler, box('ilst', ...fields)))
}
// 在原 moov 内写入标签。若媒体数据在其后，移动顶层索引会破坏分段偏移，改用原位 free 和末尾 moov。
export async function tagAudio(source, dest, t, lyrics) {
	await copyFile(source, dest)
	const file = await open(dest, 'r+')
	try {
		const { size } = await file.stat()
		let pos = 0
		const head = Buffer.alloc(8)
		while (pos + 8 <= size) {
			await file.read(head, 0, 8, pos)
			const len = head.readUInt32BE()
			if (len < 8 || len + pos > size) break
			if (head.toString('ascii', 4) === 'moov' && len < 67108864) {
				const data = Buffer.alloc(len - 8)
				await file.read(data, 0, data.length, pos + 8)
				const tagged = box('moov', data, await metadata(t, lyrics))
				if (pos + len === size) await file.write(tagged, 0, tagged.length, pos)
				else {
					// 分片 MP4 必须先有初始化段，保留原 moov，向其中插入 udta，分片相对寻址不受影响。
					if (data.includes(Buffer.from('mvex'))) {
						const block = Buffer.alloc(1024 * 1024)
						let end = size
						while (end > pos + len) {
							const n = Math.min(block.length, end - pos - len)
							end -= n
							await file.read(block, 0, n, end)
							await file.write(block, 0, n, end + tagged.length - len)
						}
						await file.write(tagged, 0, tagged.length, pos)
					} else {
						await file.write(tagged, 0, tagged.length, size)
						await file.write(Buffer.from('free'), 0, 4, pos + 4)
					}
				}
				return
			}
			pos += len
		}
		throw Error('已保存原始文件，无法嵌入标签')
	} finally {
		await file.close()
	}
}
