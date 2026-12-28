import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'

import { nowPlayingBarStore$ } from '@/hooks/stores/nowPlayingBarStore'

/** 只有聚焦页面能更新播放条颜色，歌单异步取色不改变导航栏高度。 */
export function useNowPlayingBar(backgroundColor?: string) {
	useFocusEffect(
		useCallback(() => {
			const owner = Symbol('now-playing-bar-page')
			nowPlayingBarStore$.assign({ owner, backgroundColor })

			return () => {
				// 避免旧页面延迟失焦时清掉新页面已经发布的配置。
				if (nowPlayingBarStore$.owner.peek() === owner) {
					nowPlayingBarStore$.assign({
						owner: null,
						backgroundColor: undefined,
					})
				}
			}
		}, [backgroundColor]),
	)
}
