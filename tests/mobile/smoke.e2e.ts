import { expect, test } from 'e2e'

import { openHome, selectTab } from './helpers'

test('游客可以从搜索切换到我喜欢和我的页面', async ({ app, screen }) => {
	await openHome(app, screen)
	const search = screen.getByTestId('search-bar')
	await selectTab(screen, 'tab-liked')
	await expect(
		screen
			.getByTestId('liked-empty')
			.or(screen.getByTestId('local-playlist-search'))
			.first(),
	).toBeVisible()
	await selectTab(screen, 'tab-my')
	await expect(screen.getByTestId('profile-settings')).toBeVisible()
	await selectTab(screen, 'tab-search')
	await expect(search).toBeVisible()
})

test(
	'三平台排行榜可以切换来源、打开详情并在列表内筛选',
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
		await screen
			.getByTestId('online-playlist-search')
			.fill('zzzz-no-match-21102')
		await expect(screen.getByText('未找到匹配的歌曲')).toBeVisible({
			timeout: 20000,
		})
	},
)
