import {
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'

// 只取桌面使用的图片，不加载装扮包里的脚本、视频或音频。
const parts = {
	header: 'head_bg',
	side: 'side_bg',
	footer: 'tail_bg',
	player: 'head_myself_bg',
	library: 'tail_icon_main',
	local: 'tail_icon_channel',
	bili: 'tail_icon_dynamic',
	mine: 'tail_icon_myself',
}

export function skinStore(dir, fetch, nativeImage) {
	// 列表只需要图标和名称，切换主题时避免反复解析所有大图。
	const summaries = new Map()

	function path(id) {
		if (!Number.isSafeInteger(id) || id < 1) throw Error('无效的主题编号')

		return join(dir, id + '.json')
	}

	async function image(url, icon) {
		if (!url) return
		const src = new URL(url.startsWith('//') ? 'https:' + url : url)

		if (
			!['http:', 'https:'].includes(src.protocol) ||
			!src.hostname.endsWith('.hdslb.com') ||
			src.port ||
			src.username ||
			src.password
		)
			return
		src.protocol = 'https:'

		const res = await fetch(src.href, {
			redirect: 'error',
			headers: { Referer: 'https://www.bilibili.com/' },
		})

		if (!res.ok) return
		const chunks = []
		let size = 0

		for await (const part of res.body) {
			size += part.length

			if (size > 8 * 1024 * 1024) return
			chunks.push(part)
		}

		let img = nativeImage.createFromBuffer(Buffer.concat(chunks))

		if (img.isEmpty()) return
		const { width, height } = img.getSize()
		const limit = icon ? 96 : 1800

		if (Math.max(width, height) > limit)
			img = img.resize(width > height ? { width: limit } : { height: limit })

		return img.toDataURL()
	}

	async function loadSkin(id) {
		const skin = JSON.parse(await readFile(path(id), 'utf8'))

		if (skin?.id !== id || !skin.name) throw Error('主题文件损坏')
		summaries.set(id, { id, name: skin.name, icon: skin.library })

		return skin
	}

	return {
		loadSkin,
		async installedSkins() {
			await mkdir(dir, { recursive: true })
			const items = []

			for (const file of await readdir(dir)) {
				if (!/^[1-9]\d*\.json$/.test(file)) continue
				const id = Number(file.slice(0, -5))

				try {
					if (!summaries.has(id)) await loadSkin(id)
					items.push(summaries.get(id))
				} catch {
					// 单个损坏的缓存不影响其他主题。
					continue
				}
			}

			return items
		},
		async installSkin(skin) {
			const file = path(skin.id)

			const result = {
				id: skin.id,
				name: skin.name,
				accent: skin.tail_color_selected,
			}

			await Promise.all(
				Object.entries(parts).map(async ([key, field]) => {
					const icon = field.startsWith('tail_icon')
					result[key] = await image(skin[field], icon).catch(() => undefined)
				}),
			)

			if (!result.header && !result.side && !result.footer && !result.player)
				throw Error('没有下载到可用的主题背景，请稍后重试')
			await mkdir(dir, { recursive: true })
			await writeFile(file + '.tmp', JSON.stringify(result))
			await rename(file + '.tmp', file)
			summaries.delete(skin.id)

			return result
		},
		async removeSkin(id) {
			await rm(path(id), { force: true })
			summaries.delete(id)
		},
	}
}
