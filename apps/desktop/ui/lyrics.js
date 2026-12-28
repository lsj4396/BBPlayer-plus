const lyrics = document.getElementById('lyrics')

// 关闭当前无边框窗口，由主进程的 closed 事件同步播放器状态。
document.querySelector('button').onclick = () => window.close()
window.player.onEvent((name, line) => {
	if (name === 'line') lyrics.textContent = line
})
