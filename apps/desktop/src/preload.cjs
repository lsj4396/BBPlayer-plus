const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('player', {
	flush: (data) => ipcRenderer.sendSync('flush-library', data),
	call: (method, ...args) => ipcRenderer.invoke('player', method, ...args),
	onEvent: (callback) =>
		ipcRenderer.on('event', (_, name, data) => callback(name, data)),
})
