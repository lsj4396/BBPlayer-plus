const imageUrl = (src) =>
	typeof src === 'string' && src.startsWith('data:image/png;base64,') ? src : ''

export function applySkin(skin) {
	const body = document.body
	body.classList.toggle('themed', Boolean(skin))
	const accent = /^#[\da-f]{6}$/i.test(skin?.accent) ? skin.accent : '#fb7299'
	body.style.setProperty('--skin-color', skin ? accent : '')
	for (const key of ['header', 'side', 'footer', 'player']) {
		const src =
			imageUrl(skin?.[key]) ||
			imageUrl(skin?.header) ||
			imageUrl(skin?.side) ||
			imageUrl(skin?.player) ||
			imageUrl(skin?.footer)
		body.style.setProperty('--skin-' + key, src ? 'url("' + src + '")' : '')
	}
	for (const nav of document.querySelectorAll('#nav button')) {
		nav.querySelector('.skin-icon')?.remove()
		const src = imageUrl(skin?.[nav.dataset.section])
		if (!src) continue
		const img = document.createElement('img')
		img.className = 'skin-icon'
		img.alt = ''
		img.src = src
		nav.prepend(img)
	}
}

export function themeSettings({
	form,
	group,
	db,
	save,
	call,
	button,
	ask,
	select,
	esc,
	toast,
}) {
	const library = group('我的主题')
	const installed = document.createElement('div')
	installed.className = 'skin-grid'
	library.append(installed)
	const search = group('添加 B 站主题')
	search.insertAdjacentHTML(
		'beforeend',
		'<p>搜索装扮或收藏集，下载其中的应用皮肤。主题会同步到页面、导航和播放器，保留当前深浅模式。</p><div class="tools"><input type="search" placeholder="输入主题名称，例如 2233" aria-label="主题名称" maxlength="80"><button class="primary" type="submit">搜索主题</button></div>',
	)
	const field = search.querySelector('input')
	const status = document.createElement('p')
	status.setAttribute('role', 'status')
	const results = document.createElement('div')
	results.className = 'skin-grid'
	let page = 0,
		keyword = '',
		busy = false
	const more = button('加载更多', () => find(keyword, page + 1))
	more.hidden = true
	search.append(status, results, more)

	function card(name, src) {
		const el = document.createElement('div')
		el.className = 'skin-card'
		if (src) {
			const img = document.createElement('img')
			img.alt = ''
			img.src = src
			img.loading = 'lazy'
			img.referrerPolicy = 'no-referrer'
			img.onerror = () => img.remove()
			el.append(img)
		}
		const title = document.createElement('b')
		title.textContent = name
		el.append(title)
		return el
	}

	function activate(skin) {
		if (!form.isConnected) return
		db.skinId = skin?.id ?? null
		applySkin(skin)
		save()
	}

	async function refresh() {
		const items = await call('installedSkins')
		installed.replaceChildren()
		for (const item of [{ id: null, name: '默认主题' }, ...items]) {
			const el = card(item.name, imageUrl(item.icon))
			const active = item.id === db.skinId
			const use = button(
				active ? '使用中' : '应用',
				() =>
					run(async () => {
						activate(item.id ? await call('loadSkin', item.id) : null)
						await refresh()
					}),
				active ? 'primary' : '',
			)
			use.disabled = active
			el.append(use)
			if (item.id)
				el.append(
					button('删除', async () => {
						if (
							!(await ask('删除主题', '确定删除「' + esc(item.name) + '」？'))
						)
							return
						await run(async () => {
							await call('removeSkin', item.id)
							if (db.skinId === item.id) activate(null)
							await refresh()
						})
					}),
				)
			installed.append(el)
		}
	}

	async function run(action) {
		if (busy || !form.isConnected) return
		busy = true
		form.setAttribute('aria-busy', 'true')
		try {
			await action()
		} catch (error) {
			if (form.isConnected) {
				status.textContent = '操作失败，请检查网络或重试'
				toast(error.message)
			}
		} finally {
			busy = false
			form.removeAttribute('aria-busy')
		}
	}

	function install(item) {
		return run(async () => {
			status.textContent = '正在读取「' + item.name + '」的装扮组件…'
			const skins = await call('skinVariants', item)
			if (!form.isConnected) return
			if (!skins.length) {
				status.textContent = '该装扮没有可应用的皮肤，请换一个主题'
				toast(status.textContent)
				return
			}
			let skin = skins[0]
			if (skins.length > 1) {
				const choice = await ask(
					'选择应用皮肤',
					select(
						'皮肤',
						'index',
						skins.map((s, i) => s.name || '皮肤 ' + (i + 1)),
						0,
					),
				)
				if (!choice) {
					status.textContent = ''
					return
				}
				skin = skins[choice.index]
			}
			status.textContent = '正在下载主题资源…'
			const saved = await call('installSkin', {
				...skin,
				name: skin.name || item.name,
			})
			if (!form.isConnected) return
			activate(saved)
			await refresh()
			status.textContent = '已应用「' + saved.name + '」'
			toast(status.textContent)
		})
	}

	function find(query, n) {
		if (!query) return
		return run(async () => {
			status.textContent = '正在搜索…'
			const data = await call('searchSkins', query, n)
			if (!form.isConnected) return
			if (n === 1) results.replaceChildren()
			page = n
			keyword = query
			for (const item of data.items) {
				const cover = /^https:\/\/[\w.-]+\.hdslb\.com\//i.test(item.coverUri)
					? item.coverUri
					: ''
				const el = card(item.name, cover)
				const type = document.createElement('small')
				type.textContent = item.kind === 'collection' ? '收藏集' : '装扮'
				el.append(
					type,
					button('添加并应用', () => install(item)),
				)
				results.append(el)
			}
			more.hidden = !data.more
			status.textContent = results.children.length ? '' : '没有找到可用的主题'
		})
	}
	form.onsubmit = (event) => {
		event.preventDefault()
		void find(field.value.trim(), 1)
	}
	void run(refresh)
}
