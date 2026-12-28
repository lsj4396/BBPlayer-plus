import { expect, test } from 'e2e'

import { openHome, selectTab } from './helpers'

test('游客切换底部标签时，已有的播放条保持在导航栏上方', async ({
	app,
	screen,
}) => {
	await openHome(app, screen)
	const search = screen.getByTestId('search-bar')
	const bar = screen.getByTestId('now-playing-bar')
	const hasTrack = await bar.isVisible()
	await expect(screen.getByTestId('tab-settings')).not.toBeVisible()
	await expect(screen.getByTestId('tab-liked')).not.toBeVisible()
	await expect(screen.getByTestId('discovery-settings')).not.toBeVisible()

	// 复用设备上的播放队列，空队列时仍检查导航，不依赖在线音频。
	async function checkBarAboveTab(tab: string) {
		if (!hasTrack) return
		await expect(bar).toBeVisible()
		const player = await bar.boundingBox()
		const button = await screen.getByTestId(tab).boundingBox()

		if (!player || !button) throw new Error('无法测量播放条或导航按钮')
		expect(player.y + player.height).toBeLessThanOrEqual(button.y + 1)
	}

	await selectTab(screen, 'tab-library')
	await expect(screen.getByTestId('library-settings')).not.toBeVisible()
	await screen.getByTestId('library-tab-local').tap()
	const liked = screen.getByTestId('library-liked')
	const create = screen.getByTestId('library-create-playlist')
	await expect(liked).toBeVisible()
	await expect(create).toBeVisible()
	await expect(screen.getByTestId('library-playlist-search')).not.toBeVisible()
	const left = await liked.boundingBox()
	const right = await create.boundingBox()

	if (!left || !right) throw new Error('无法测量歌单快捷入口')
	expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1)
	expect(left.x + left.width).toBeLessThanOrEqual(right.x)
	await checkBarAboveTab('tab-library')
	await liked.tap()
	await expect(
		screen
			.getByTestId('liked-empty')
			.or(screen.getByTestId('local-playlist-search'))
			.first(),
	).toBeVisible()
	await expect(screen.getByTestId('liked-settings')).not.toBeVisible()
	await app.back()
	await expect(screen.getByTestId('tab-library')).toBeSelected()
	await checkBarAboveTab('tab-library')
	await selectTab(screen, 'tab-my')
	await checkBarAboveTab('tab-my')
	await screen.getByTestId('profile-settings').tap()
	await expect(screen.getByTestId('settings-playback')).toBeVisible()
	await expect(bar).not.toBeVisible()
	await app.back()
	await expect(screen.getByTestId('tab-my')).toBeSelected()
	await expect(screen.getByTestId('profile-settings')).toBeVisible()
	await checkBarAboveTab('tab-my')
	await selectTab(screen, 'tab-search')
	await expect(search).toBeVisible()
	await checkBarAboveTab('tab-search')
})

test(
	'三平台排行榜可以切换来源、选择批量导入目标并在列表内筛选',
	{ timeout: 120_000, tags: ['online'] },
	async ({ app, screen }) => {
		await openHome(app, screen)
		await screen.getByTestId('discover-chart-bar').tap()

		for (const source of ['qq', 'kugou', 'netease']) {
			await screen.getByTestId('source-' + source).tap()
			await expect(
				screen.getByTestId(new RegExp('^collection-' + source + '-')).first(),
			).toBeVisible({ timeout: 20000 })
		}

		await screen
			.getByTestId(/^collection-netease-/)
			.first()
			.tap()
		await expect(screen.getByTestId(/^catalog-song-/).first()).toBeVisible({
			timeout: 20000,
		})
		await screen.getByTestId('catalog-import').tap()
		await expect(screen.getByTestId('catalog-import-liked')).toBeVisible()
		await screen.getByTestId('catalog-import-new').tap()
		await expect(screen.getByTestId('catalog-import-name')).toBeVisible()
		await screen.getByTestId('catalog-import-cancel').tap()
		await screen
			.getByTestId('online-playlist-search')
			.fill('zzzz-no-match-21102')
		await expect(screen.getByText('未找到匹配的歌曲')).toBeVisible({
			timeout: 20000,
		})
	},
)
