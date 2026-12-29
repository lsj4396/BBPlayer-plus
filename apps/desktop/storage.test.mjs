import assert from 'node:assert/strict'
import {
	mkdtempSync,
	mkdirSync,
	existsSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { migrateData, readDataLocation } from './src/dataLocation.mjs'
import { validLibrary } from './src/library.mjs'
import { serveMedia } from './src/media.mjs'
import { skinStore } from './src/skins.mjs'
import { libraryStore } from './src/store.mjs'

function temp(t) {
	const dir = mkdtempSync(join(tmpdir(), 'bbplayer-test-'))
	t.after(() => rmSync(dir, { recursive: true, force: true }))

	return dir
}

const track = { title: '曲名', bvid: 'BV1234567890' }

const library = () => ({
	version: 1,
	lists: [{ name: '我喜欢', items: [track] }],
	queue: [track],
	eq: Array(8).fill(0),
	history: [],
	index: 0,
})

test('异常歌单、历史、队列或均衡器不会覆盖本机音乐库', (t) => {
	const path = join(temp(t), 'library.json')
	const store = libraryStore(path)
	assert.equal(store.load(), null)
	store.save(library())

	for (const invalid of [
		{ eq: [0] },
		{ queue: [{}] },
		{ queue: [{ song: {} }] },
		{ history: [null] },
		{ downloads: [null] },
		{ lists: [] },
		{ volume: 5 },
		{ lyrics: null },
		{ searchHistory: {} },
		{ rate: 0 },
	]) {
		assert.throws(() => store.save({ ...library(), ...invalid }, true))
	}

	assert.deepEqual(JSON.parse(readFileSync(path)), library())
})

test('备份兼容未匹配的队列项及共享分 P，修正越界播放位置', (t) => {
	const value = library()
	value.queue.push({
		title: '待匹配',
		song: { key: 'qqmusic:1', title: '待匹配', artists: ['作者'] },
	})
	value.lists[0].items.push({ ...track, cid: 100, part: 'cid-100' })
	value.index = -1
	assert.equal(validLibrary(value), true)
	const path = join(temp(t), 'library.json')
	writeFileSync(path, '\uFEFF' + JSON.stringify(value))
	assert.equal(libraryStore(path).load().index, 0)
})

test('恢复前备份原库，损坏后可回退并保留损坏文件', (t) => {
	const dir = temp(t),
		path = join(dir, 'library.json')

	const original = library()
	const store = libraryStore(path)
	store.load()
	store.save(original)
	store.save({ ...original, volume: 0.4 }, true)
	assert.deepEqual(JSON.parse(readFileSync(path + '.bak')), original)
	writeFileSync(path, 'broken')
	const warnings = []
	const next = libraryStore(path)
	assert.deepEqual(
		next.load((w) => warnings.push(w)),
		original,
	)
	assert.ok(warnings.length)

	const damaged = readdirSync(dir).find((f) =>
		f.startsWith('library.json.damaged-'),
	)

	assert.equal(readFileSync(join(dir, damaged), 'utf8'), 'broken')
	next.save({ ...original, volume: 0.5 })
	assert.deepEqual(JSON.parse(readFileSync(path + '.bak')), original)
})

test('本地文件不存在、零字节、区间越界及取消读取均返回确定的状态', async (t) => {
	const file = join(temp(t), 'media')

	const load = (headers = {}, signal) =>
		serveMedia(new Request('bbmedia://audio/item', { headers, signal }), {
			file,
		})

	assert.equal((await load()).status, 404)
	writeFileSync(file, '')
	assert.equal((await load()).status, 404)
	writeFileSync(file, '012345')
	assert.equal(await (await load({ Range: 'bytes=-2' })).text(), '45')
	assert.equal((await load({ Range: 'bytes=8-' })).status, 416)
	assert.equal((await load({}, AbortSignal.abort())).status, 499)
})

test('上游空响应不应被标为可用媒体', async () => {
	const response = await serveMedia(
		new Request('bbmedia://audio/item'),
		{ urls: ['test'] },
		async () => new Response('', { headers: { 'Content-Length': '0' } }),
	)

	assert.equal(response.status, 502)
})

test('恢复前的回滚副本含尚未写入磁盘的收藏，重新加载后不会被自动保存覆盖', (t) => {
	const path = join(temp(t), 'library.json')
	const store = libraryStore(path)
	store.load()
	store.save(library())
	const previous = library()
	previous.lists[0].items = []
	const restored = { ...library(), volume: 0.25 }
	store.save(restored, true, previous)
	assert.deepEqual(store.load(), restored)
	store.save({ ...restored, volume: 0.3 })
	assert.deepEqual(JSON.parse(readFileSync(path + '.bak')), previous)
})

test('主题缓存仅下载 B 站图片，失败时保留已安装文件，支持离线重新加载和删除', async (t) => {
	const dir = temp(t)
	const requests = []
	const pixel = 'data:image/png;base64,QUJD'

	const nativeImage = {
		createFromBuffer: () => ({
			isEmpty: () => false,
			getSize: () => ({ width: 96, height: 96 }),
			toDataURL: () => pixel,
		}),
	}

	const store = skinStore(
		dir,
		async (url) => {
			requests.push(url)

			return new Response('image')
		},
		nativeImage,
	)

	const item = {
		id: 42,
		name: '主题',
		head_bg: 'https://i0.hdslb.com/bfs/garb/item/fixture.png',
		side_bg: 'https://example.invalid/img.png',
	}

	await store.installSkin(item)
	assert.deepEqual(requests, [item.head_bg])
	await assert.rejects(
		store.installSkin({ ...item, head_bg: 'file:///temp/image.jpg' }),
	)
	assert.equal((await store.loadSkin(42)).header, pixel)
	assert.equal((await store.installedSkins()).length, 1)
	await assert.rejects(store.loadSkin('../invalid'))
	await store.removeSkin(42)
	assert.deepEqual(await store.installedSkins(), [])
})

test('外链歌曲在歌单、队列中保存及恢复，不能冒充已缓存音频', (t) => {
	const path = join(temp(t), 'library.json')
	const value = library()

	const item = {
		title: '未匹配',
		artist: '作者',
		song: {
			title: '未匹配',
			artists: ['作者'],
			key: 'external::1',
			duration: 66000,
		},
	}

	value.lists[0].items.push(item)
	value.queue.push(item)
	const store = libraryStore(path)
	store.load()
	store.save(value, true)
	assert.deepEqual(libraryStore(path).load().lists, value.lists)
	assert.equal(validLibrary({ ...value, downloads: [item] }), false)
	assert.equal(
		validLibrary({ ...value, history: [{ t: item, date: 1, seconds: 20 }] }),
		false,
	)
	item.song.duration = -1
	assert.equal(validLibrary(value), false)
})

test('数据目录双向迁移和重启定位，保留会话与无关文件，复制中的新进度可写入', async (t) => {
	const home = temp(t)
	const target = join(temp(t), '音乐 资料')
	const other = temp(t)
	const audio = join('audio', 'a'.repeat(64) + '.m4a')

	mkdirSync(target)
	mkdirSync(join(home, 'audio'))
	mkdirSync(join(home, 'skins'))
	writeFileSync(join(home, 'library.json'), JSON.stringify(library()))
	writeFileSync(join(home, 'library.json.bak'), JSON.stringify(library()))
	writeFileSync(join(home, 'library.json.damaged-1'), 'old')
	writeFileSync(join(home, 'Cookies'), 'session')
	writeFileSync(join(home, 'audio', 'keep.txt'), 'other')
	writeFileSync(join(home, audio), Buffer.alloc(512000))
	writeFileSync(join(home, 'skins', '11.json'), 'skin')
	writeFileSync(join(target, '无关.txt'), 'keep')
	assert.equal(readDataLocation(home), home)

	const moving = migrateData(home, home, target)

	writeFileSync(
		join(home, 'library.json'),
		JSON.stringify({ ...library(), volume: 0.31 }),
	)

	const moved = await moving

	assert.equal(readDataLocation(home), target)
	assert.equal(moved.library.load().volume, 0.31)
	assert.deepEqual(moved.retained, [])
	assert.equal(existsSync(join(home, audio)), false)
	assert.equal(readFileSync(join(home, 'Cookies'), 'utf8'), 'session')
	assert.equal(readFileSync(join(home, 'audio', 'keep.txt'), 'utf8'), 'other')
	assert.equal(readFileSync(join(target, audio)).length, 512000)
	assert.equal(readFileSync(join(target, 'skins', '11.json'), 'utf8'), 'skin')
	assert.equal(
		readFileSync(join(target, 'library.json.damaged-1'), 'utf8'),
		'old',
	)
	assert.ok(existsSync(join(target, 'library.json.bak')))
	moved.library.save({ ...library(), volume: 0.6 })
	await migrateData(home, target, other)
	assert.equal(readDataLocation(home), other)
	assert.equal(readFileSync(join(target, '无关.txt'), 'utf8'), 'keep')

	const reset = await migrateData(home, other, home)

	assert.equal(readDataLocation(home), home)
	assert.equal(reset.library.load().volume, 0.6)
	assert.equal(existsSync(join(home, audio)), true)
})

test('迁移拒绝嵌套、冲突和损坏的库，失败不切换，不覆盖现有文件', async (t) => {
	const home = temp(t)
	const target = temp(t)
	const file = join(home, 'library.json')
	const nested = join(home, 'child')

	mkdirSync(nested)
	writeFileSync(file, 'invalid')
	writeFileSync(join(target, 'library.json'), 'user')
	await assert.rejects(migrateData(home, home, target), /已有音乐库/)
	assert.equal(readFileSync(join(target, 'library.json'), 'utf8'), 'user')
	await assert.rejects(migrateData(home, home, nested), /相互独立/)
	await assert.rejects(migrateData(home, home, temp(t)))
	assert.equal(readDataLocation(home), home)
	assert.equal(readFileSync(file, 'utf8'), 'invalid')
	assert.equal(await migrateData(home, home, home), null)
})

test('外接盘不可用时不会自动回退为空音乐库', async (t) => {
	const home = temp(t)
	const target = join(temp(t), 'music')

	mkdirSync(target)
	writeFileSync(join(home, 'library.json'), JSON.stringify(library()))
	await migrateData(home, home, target)
	const pointer = join(home, 'data-location.json')
	const saved = JSON.parse(readFileSync(pointer, 'utf8'))

	writeFileSync(
		pointer,
		JSON.stringify({ ...saved, root: target + '-offline' }),
	)
	assert.throws(() => readDataLocation(home))
	writeFileSync(pointer, JSON.stringify({ ...saved, id: 'wrong-drive' }))
	assert.throws(() => readDataLocation(home))
	writeFileSync(pointer, JSON.stringify(saved))
	assert.equal(readDataLocation(home), target)
})
