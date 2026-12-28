const lyrics = document.getElementById('lyrics')
const panel = document.querySelector('main')
const lock = document.getElementById('lock')
const mask = document.getElementById('mask')

function updateButton(button, pressed, label) {
	button.title = label
	button.setAttribute('aria-label', label)
	button.setAttribute('aria-pressed', String(pressed))
}

lock.onclick = async () => {
	const locked = !panel.classList.contains('locked')
	lock.disabled = true
	try {
		await window.player.call('lockLyrics', locked)
		panel.classList.toggle('locked', locked)
		updateButton(lock, locked, locked ? '解锁悬浮歌词' : '锁定悬浮歌词')
	} finally {
		lock.disabled = false
	}
}

mask.onclick = () => {
	const hidden = panel.classList.toggle('unmasked')
	updateButton(mask, hidden, hidden ? '显示遮罩' : '隐藏遮罩')
}

// 关闭当前无边框窗口，由主进程的 closed 事件同步播放器状态。
document.getElementById('close').onclick = () => window.close()
window.player.onEvent((name, line) => {
	if (name === 'line') lyrics.textContent = line
})
