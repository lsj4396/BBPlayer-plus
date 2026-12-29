import Color from 'color'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import { memo, useMemo } from 'react'
import { StyleSheet, View } from 'react-native'
import { useTheme } from 'react-native-paper'

import useAppStore from '@/hooks/stores/useAppStore'
import useSkinStore from '@/hooks/stores/useSkinStore'
import useActiveSkin from '@/hooks/theme/useActiveSkin'

function tint(color: string, opacity: number) {
	return Color(color).alpha(opacity).rgb().string()
}

// 整页共享一层柔焦背景，滚动列表只叠加半透明材质。
export const GlassBackdrop = memo(function GlassBackdrop() {
	const { colors, dark } = useTheme()
	const plain = useAppStore((s) => s.settings.pureWhiteBackground)
	const skin = useActiveSkin()
	const index = useSkinStore((s) => s.activeSkinIndex)
	const head = skin?.skins[index]?.background.head

	if (plain) return null

	return (
		<View
			pointerEvents='none'
			style={StyleSheet.absoluteFill}
		>
			{head && (
				<Image
					source={head}
					blurRadius={32}
					style={[StyleSheet.absoluteFill, { opacity: dark ? 0.2 : 0.15 }]}
					contentFit='cover'
					cachePolicy='memory-disk'
				/>
			)}
			<LinearGradient
				style={StyleSheet.absoluteFill}
				start={{ x: 0, y: 0 }}
				end={{ x: 1, y: 1 }}
				colors={[
					tint(colors.primary, dark ? 0.21 : 0.16),
					tint(colors.secondary, 0.04),
					tint(colors.tertiary, dark ? 0.18 : 0.13),
				]}
			/>
		</View>
	)
})

export function useGlass() {
	const { colors, dark } = useTheme()
	const plain = useAppStore((s) => s.settings.pureWhiteBackground)

	return useMemo(() => {
		const edge = tint(colors.onSurface, dark ? 0.14 : 0.09)

		const panel = {
			backgroundColor: plain
				? colors.background
				: tint(colors.elevation.level1, dark ? 0.69 : 0.62),
			borderColor: edge,
			borderTopColor: plain ? edge : dark ? '#ffffff38' : '#ffffffeb',
			borderWidth: 1,
			borderRadius: 20,
		}

		return {
			panel,
			control: {
				...panel,
				backgroundColor: plain
					? colors.surfaceVariant
					: tint(colors.elevation.level2, 0.88),
			},
			row: { ...panel, borderRadius: 16, marginVertical: 4 },
			bar: plain ? colors.background : tint(colors.elevation.level2, 0.95),
		}
	}, [colors, dark, plain])
}
