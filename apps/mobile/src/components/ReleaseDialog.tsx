import { usePathname } from 'expo-router'
import { useState } from 'react'
import { ScrollView } from 'react-native'
import { Dialog, Portal, Text } from 'react-native-paper'

import Button from '@/components/common/Button'
import notes from '@/releaseNotes.json'
import { storage } from '@/utils/mmkv'

export default function ReleaseDialog() {
	const path = usePathname()
	const [seen, setSeen] = useState(() => storage.getString('seenRelease'))

	// 首次安装先完成引导，返回主页时再展示。
	if (
		seen === notes.version ||
		path === '/onboarding' ||
		storage.getBoolean('first_open') !== false
	)
		return null

	function dismiss() {
		storage.set('seenRelease', notes.version)
		setSeen(notes.version)
	}

	return (
		<Portal>
			<Dialog
				visible
				onDismiss={dismiss}
			>
				<Dialog.Title>更新记录 · v{notes.version}</Dialog.Title>
				<Dialog.ScrollArea>
					<ScrollView>
						<Text variant='bodyLarge'>
							{notes.common}
							{'\n\n'}
							{notes.android}
						</Text>
					</ScrollView>
				</Dialog.ScrollArea>
				<Dialog.Actions>
					<Button
						testID='release-dismiss'
						mode='text'
						onPress={dismiss}
					>
						知道了
					</Button>
				</Dialog.Actions>
			</Dialog>
		</Portal>
	)
}
