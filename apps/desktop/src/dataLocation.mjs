import { createHash, randomUUID } from 'node:crypto'
import {
	constants,
	copyFileSync,
	createReadStream,
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	statfsSync,
	unlinkSync,
	writeFileSync,
} from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import { libraryStore } from './store.mjs'

const pointer = 'data-location.json'
const marker = '.bbplayer-data'
const libraryFile = /^library\.json(?:\.bak|\.damaged-\d+)?$/

// Chromium 会话和定位文件始终留在原用户目录。外接盘断开时不可静默切回空库。
export function readDataLocation(home) {
	const path = join(home, pointer)

	if (!existsSync(path)) return home
	const { root, id } = JSON.parse(readFileSync(path, 'utf8'))

	if (
		!isAbsolute(root) ||
		!id ||
		readFileSync(join(root, marker), 'utf8') !== id
	)
		throw Error('无法确认数据目录，请检查原磁盘和目录')

	if (
		!existsSync(join(root, 'library.json')) &&
		!existsSync(join(root, 'library.json.bak'))
	)
		throw Error('所选数据目录中的音乐库无法读取')

	return root
}

function contains(parent, child) {
	const path = relative(parent, child)

	return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

function managed(dir, name) {
	return dir === 'audio'
		? /^[a-f0-9]{64}\.m4a$/i.test(name)
		: /^[1-9]\d*\.json$/i.test(name)
}

function checkTarget(home, source, target) {
	for (const original of [source, home]) {
		if (original === home && target === home && source !== home) continue

		if (contains(original, target) || contains(target, original))
			throw Error('请选择与原数据目录相互独立的文件夹')
	}

	const files = readdirSync(target)

	if (
		files.some(
			(name) =>
				libraryFile.test(name.toLowerCase()) || name.toLowerCase() === marker,
		)
	)
		throw Error('目标目录已有音乐库，请另选目录以免覆盖')

	for (const folder of ['audio', 'skins']) {
		const path = join(target, folder)
		const stat = lstatSync(path, { throwIfNoEntry: false })

		if (
			stat &&
			(!stat.isDirectory() ||
				stat.isSymbolicLink() ||
				readdirSync(path).some((name) => managed(folder, name)))
		)
			throw Error('目标目录的 ' + folder + ' 已被占用，请另选目录')
	}
}

async function digest(path) {
	const hash = createHash('sha256')

	for await (const chunk of createReadStream(path)) hash.update(chunk)

	return hash.digest('hex')
}

function inventory(source) {
	const files = []

	for (const dir of ['audio', 'skins']) {
		const path = join(source, dir)

		if (!existsSync(path)) continue

		if (lstatSync(path).isSymbolicLink()) throw Error('不迁移符号链接目录')

		for (const entry of readdirSync(path, { withFileTypes: true })) {
			const owned = managed(dir, entry.name)

			if (!owned) continue

			if (!entry.isFile()) throw Error('无法迁移非普通文件 ' + entry.name)
			files.push(join(dir, entry.name))
		}
	}

	return files
}

// 大文件异步复制，原音乐库在此期间仍可正常保存。最后同步切换，避免丢失复制期间的播放进度。
export async function migrateData(defaultDir, currentDir, destination) {
	const home = realpathSync(defaultDir)
	const source = realpathSync(currentDir)
	const target = realpathSync(destination)

	if (!relative(source, target)) return null
	checkTarget(home, source, target)

	const files = inventory(source)

	const snapshots = () =>
		readdirSync(source).filter((name) => libraryFile.test(name))

	const bytes = [...files, ...snapshots()].reduce(
		(size, file) => size + lstatSync(join(source, file)).size,
		0,
	)

	const { bavail, bsize } = statfsSync(target)

	if (bytes > bavail * bsize) throw Error('目标磁盘空间不足，未切换数据目录')

	const created = []
	const id = randomUUID()
	const config = join(home, pointer)
	const pending = config + '.' + id
	let library

	try {
		for (const dir of ['audio', 'skins'])
			mkdirSync(join(target, dir), { recursive: true })

		for (const file of files) {
			const from = join(source, file)
			const to = join(target, file)

			await copyFile(from, to, constants.COPYFILE_EXCL)
			created.push(file)

			const [original, copy] = await Promise.all([digest(from), digest(to)])

			if (original !== copy) throw Error('数据校验失败，已保留原目录')
		}

		for (const file of snapshots()) {
			const from = join(source, file)
			const to = join(target, file)

			if (!lstatSync(from).isFile()) throw Error('音乐库文件异常')
			copyFileSync(from, to, constants.COPYFILE_EXCL)
			created.push(file)

			if (!readFileSync(from).equals(readFileSync(to)))
				throw Error('音乐库校验失败')
		}

		library = libraryStore(join(target, 'library.json'))

		if (
			!library.load((message) => {
				throw Error(message)
			})
		)
			throw Error('没有可迁移的音乐库')

		if (target === home) unlinkSync(config)
		else {
			writeFileSync(join(target, marker), id, { flag: 'wx', flush: true })
			created.push(marker)
			writeFileSync(pending, JSON.stringify({ root: target, id }), {
				flag: 'wx',
				flush: true,
			})
			renameSync(pending, config)
		}
	} catch (error) {
		// 只撤销本次创建的副本，绝不删除目标中的原有文件。
		for (const path of [
			...created.map((file) => join(target, file)),
			pending,
		]) {
			try {
				unlinkSync(path)
			} catch {}
		}

		throw error
	}

	// 定位文件已提交才清理原文件。被播放器或系统短暂锁定的旧文件保留。
	const retained = []

	for (const file of created
		.filter((name) => name !== marker)
		.concat(source !== home ? [marker] : [])) {
		try {
			unlinkSync(join(source, file))
		} catch {
			retained.push(file)
		}
	}

	return { root: target, library, retained }
}
