const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('player', {
	call: (method, ...args) => ipcRenderer.invoke('player', method, ...args),
	onEvent: (callback) =>
		ipcRenderer.on('event', (_, name, data) => callback(name, data)),
})
