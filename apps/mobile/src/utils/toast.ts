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

const show = (message: string, options?: Options) => {
	return sonner(message, {
		description: options?.description,
		duration: options?.duration,
		id: options?.id,
		action: options?.action,
	})
}

const success = (message: string, options?: Options) => {
	void Haptics.performHaptics(Haptics.AndroidHaptics.Confirm)

	// 静默完成操作，同时收起同 ID 的进度提示。保留带撤销等操作的通知。
	if (options?.action) return show(message, options)

	if (options?.id != null) sonner.dismiss(options.id)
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

const info = (message: string, options?: Options) => {
	return sonner.info(message, {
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

const loading = (message: string, options?: Options) => {
	return sonner.loading(message, {
		description: options?.description,
		duration: options?.duration,
		id: options?.id,
		action: options?.action,
	})
}

const toast = {
	show,
	success,
	error,
	info,
	loading,
	dismiss,
}

export default toast
