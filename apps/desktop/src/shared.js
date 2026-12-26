import { createHash } from 'node:crypto'

import { generateKeyBetween } from 'fractional-indexing'

import { fetch } from './bridge'

// 共享账号与 B 站登录相互独立。令牌只留在当前主进程内。
let token
async function api(path, body, method = body ? 'POST' : 'GET') {
	const res = await fetch('https://be.bbplayer.roitium.com' + path, {
		method,
		headers: {
			'Content-Type': 'application/json',
			...(token ? { Authorization: 'Bearer ' + token } : {}),
		},
		redirect: 'error',
		body: body ? JSON.stringify(body) : undefined,
	})
	if (res.status === 401) token = undefined
	const data = await res.json()
	if (!res.ok) throw Error(data.summary || data.error || '共享服务请求失败')
	return data
}
function endpoint(id) {
	if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error('共享歌单 ID 无效')
	return '/playlists/' + id
}
async function pull(id) {
	const { metadata, tracks } = await api(endpoint(id) + '/changes?since=0')
	const active = tracks
		.filter((r) => r.op === 'upsert')
		.sort((a, b) =>
			a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0,
		)
	const revision = createHash('sha256')
		.update(JSON.stringify([metadata, active]))
		.digest('hex')
	const items = active.map(({ track: t }) => ({
		title: t.title,
		artist: t.artist_name || '',
		mid: t.artist_id,
		cover: t.cover_url,
		duration: t.duration || 0,
		bvid: t.bilibili_bvid,
		cid: Number(t.bilibili_cid) || undefined,
		part: t.bilibili_cid ? 'cid-' + t.bilibili_cid : undefined,
		cloudKey: t.unique_key,
	}))
	return { name: metadata.title, items, shareId: id, revision }
}
function encode(items) {
	let sort = null
	return items.map((t) => {
		const cid = t.part && t.cid ? String(t.cid) : undefined
		const unique_key =
			t.cloudKey || 'bilibili::' + t.bvid + (cid ? '::' + cid : '')
		sort = generateKeyBetween(sort, null)
		return {
			track: {
				unique_key,
				title: t.title,
				artist_name: t.artist,
				artist_id: t.mid ? String(t.mid) : undefined,
				cover_url: t.cover,
				duration: t.duration,
				bilibili_bvid: t.bvid,
				bilibili_cid: cid,
			},
			sort_key: sort,
		}
	})
}
export async function shared(op, value) {
	if (op === 'ready') return Boolean(token)
	if (op === 'logout') {
		token = null
		return
	}
	if (op === 'auth') {
		const { action, username, password } = value
		token = (
			await api(action === 'login' ? '/auth/login' : '/auth/register', {
				username,
				password,
			})
		).token
		return
	}
	if (!token) throw Error('请登录共享账号')
	switch (op) {
		case 'mine':
			return (await api('/me/playlists')).playlists
		case 'create': {
			const { playlist } = await api('/playlists', {
				title: value.name,
				tracks: encode(value.items),
			})
			const { shareId, revision } = await pull(playlist.id)
			return { shareId, revision }
		}
		case 'pull':
			return pull(value)
		case 'invite': {
			const path = endpoint(value) + '/invite'
			return (
				(await api(path)).editor_invite_code ||
				(await api(path + '/rotate', {})).editor_invite_code
			)
		}
		case 'join': {
			const u = new URL(value)
			const id = u.searchParams.get('shareId')
			await api(endpoint(id) + '/subscribe', {
				invite_code: u.searchParams.get('inviteCode') || undefined,
			})
			return id
		}
		case 'push': {
			const path = endpoint(value.shareId)
			const live = await pull(value.shareId)
			if (live.revision !== value.revision)
				throw Error('共享歌单已有新版本。请先导出本地副本，再拉取云端版本。')
			const operation_at = Date.now()
			const changes = encode(value.items).map((row) => ({
				...row,
				op: 'upsert',
				operation_at,
			}))
			const keep = new Set(changes.map((r) => r.track.unique_key))
			for (const t of live.items)
				if (!keep.has(t.cloudKey))
					changes.push({
						op: 'remove',
						track_unique_key: t.cloudKey,
						operation_at,
					})
			if (changes.length) await api(path + '/changes', { changes })
			if (live.name !== value.name)
				await api(path, { title: value.name }, 'PATCH')
			return { revision: (await pull(value.shareId)).revision }
		}
		default:
			throw Error('未知共享操作')
	}
}
