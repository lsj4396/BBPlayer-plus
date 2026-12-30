const control = (op) => window.player.call('miniControl', op)
for (const [id, op] of Object.entries({
	prev: 0,
	play: 1,
	next: 2,
	main: 'main',
	close: 'close',
}))
	document.getElementById(id).onclick = () => control(op)
document.getElementById('pin').onclick = async (e) => {
	e.target.textContent = (await control('pin')) ? '已置顶' : '置顶'
}
window.player.onEvent((name, state) => {
	if (name !== 'state') return
	document.querySelector('b').textContent = state.title
	document.getElementById('play').textContent = state.playing ? '暂停' : '播放'
})
