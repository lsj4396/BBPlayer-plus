import { LinearGradient } from 'expo-linear-gradient'
import { Icon } from 'react-native-paper'

export function LikedCover({ size }: { size: number }) {
	return (
		<LinearGradient
			colors={['#ffad92', '#f85178', '#c93265']}
			start={{ x: 0, y: 0 }}
			end={{ x: 1, y: 1 }}
			style={{
				width: size,
				height: size,
				borderRadius: size * 0.16,
				alignItems: 'center',
				justifyContent: 'center',
			}}
		>
			<Icon
				source='heart'
				size={size * 0.5}
				color='white'
			/>
		</LinearGradient>
	)
}
