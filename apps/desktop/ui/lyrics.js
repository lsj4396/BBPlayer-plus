window.player.onEvent(
	(_, line) => (document.querySelector('div').textContent = line),
)
document.querySelector('button').onclick = () =>
	window.player.call('float', false)
