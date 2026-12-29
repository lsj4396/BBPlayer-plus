import { toast as sonner } from 'sonner-native'

import * as Haptics from './haptics'

interface Options {
	description?: string
	id?: string | number
	duration?: number
	action?: {
		label: string
		onClick: () => void
	}
}

// 常规操作不弹框。保留调用方用于关联异步错误、撤销和关闭的 ID。
let nextSilentId = 0

const silent = (_message: string, options?: Options) =>
	options?.id ?? 'silent-' + ++nextSilentId

const success = (message: string, options?: Options) => {
	void Haptics.performHaptics(Haptics.AndroidHaptics.Confirm)

	if (options?.id != null) sonner.dismiss(options.id)

	return silent(message, options)
}

const error = (message: string, options?: Options) => {
	void Haptics.performHaptics(Haptics.AndroidHaptics.Reject)

	return sonner.error(message, {
		description: options?.description,
		duration: options?.duration,
		id: options?.id,
		action: options?.action,
	})
}

const dismiss = (id?: string | number) => {
	if (id !== undefined && id !== null) {
		sonner.dismiss(id)
	} else {
		sonner.dismiss()
	}
}

const toast = {
	show: silent,
	success,
	error,
	info: silent,
	loading: silent,
	dismiss,
}

export default toast
