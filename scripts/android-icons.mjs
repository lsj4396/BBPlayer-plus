import { copyFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import sharp from 'sharp'

// Release 会复用已有的 Expo 原生工程，必须同步更新各密度的启动器与启动画面。
const app = resolve(import.meta.dirname, '../apps/mobile')
const res = resolve(app, 'android/app/src/main/res')
const images = resolve(app, 'assets/images')
const sizes = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

async function generate([density, scale]) {
	const mipmap = resolve(res, 'mipmap-' + density)
	const drawable = resolve(res, 'drawable-' + density)

	await mkdir(mipmap, { recursive: true })
	await mkdir(drawable, { recursive: true })

	for (const [file, asset, size] of [
		['ic_launcher', 'icon', 48],
		['ic_launcher_foreground', 'adaptive-icon', 108],
		['ic_launcher_monochrome', 'monochrome-icon', 108],
	]) {
		await sharp(resolve(images, asset + '.png'))
			.resize(size * scale)
			.webp({ lossless: true })
			.toFile(resolve(mipmap, file + '.webp'))
	}

	await copyFile(
		resolve(mipmap, 'ic_launcher.webp'),
		resolve(mipmap, 'ic_launcher_round.webp'),
	)

	const logo = await sharp(resolve(images, 'splash-icon.png'))
		.resize(120 * scale)
		.png()
		.toBuffer()

	const pad = 84 * scale

	await sharp(logo)
		.extend({
			top: pad,
			bottom: pad,
			left: pad,
			right: pad,
			background: '#00000000',
		})
		.toFile(resolve(drawable, 'bootsplash_logo.png'))
	await copyFile(
		resolve(drawable, 'bootsplash_logo.png'),
		resolve(drawable, 'splashscreen_logo.png'),
	)
}

await Promise.all(Object.entries(sizes).map(generate))

await copyFile(
	resolve(images, 'media3_notification_small_icon.png'),
	resolve(res, 'drawable/media3_notification_small_icon.png'),
)
