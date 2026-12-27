import {
	copyFileSync,
	existsSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from 'node:fs'

import { validLibrary, queueIndex } from './library.mjs'

function read(file) {
	const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))

	if (!validLibrary(data)) throw Error('音乐库结构不完整')
	data.index = queueIndex(data)

	return data
}

export function libraryStore(file) {
	const backup = file + '.bak'

	let writable = false,
		backedUp = false

	function load(warn = () => {}) {
		writable = false
		let data = null

		if (existsSync(file)) {
			try {
				data = read(file)
			} catch (error) {
				if (error.code) throw error
				// 保留原文件，避免首次自动保存覆盖尚可手工恢复的数据。
				const damaged = file + '.damaged-' + Date.now()
				copyFileSync(file, damaged)
				backedUp = true
				warn('音乐库损坏，原文件已另存为 ' + damaged)
			}
		}

		if (!data && existsSync(backup)) {
			data = read(backup)
			backedUp = true
			warn('已加载上次保存的音乐库副本，原文件仍保留在数据目录')
		}

		writable = true

		return data
	}

	function save(data, restore = false, previous) {
		if (!writable && !restore) throw Error('音乐库读取失败，已阻止覆盖原文件')

		if (!validLibrary(data)) throw Error('音乐库数据不完整，未覆盖原文件')

		if (restore && previous && writable) {
			// 渲染进程可能还有防抖等待中的修改，用确认恢复时的快照作为回滚点。
			if (!validLibrary(previous)) throw Error('原音乐库状态异常，未执行恢复')
			writeFileSync(backup + '.tmp', JSON.stringify(previous), { flush: true })
			renameSync(backup + '.tmp', backup)
			backedUp = true
		} else if ((!backedUp || restore) && existsSync(file) && writable) {
			// 仅备份通过校验的旧库，避免损坏文件污染可用副本。
			let valid = false

			try {
				read(file)
				valid = true
			} catch (error) {
				if (error.code) throw error
			}

			if (valid) {
				copyFileSync(file, backup + '.tmp')
				renameSync(backup + '.tmp', backup)
			}

			backedUp = true
		}

		writeFileSync(file + '.tmp', JSON.stringify(data), { flush: true })
		renameSync(file + '.tmp', file)
		writable = true
	}

	return { load, save }
}
