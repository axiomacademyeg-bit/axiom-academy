const { contextBridge, ipcRenderer } = require('electron')

if (location.origin === 'https://axiomacademyeg.com') {
  const info = ipcRenderer.sendSync('desktop-info')
  contextBridge.exposeInMainWorld('academyDesktop', {
    platform: info.platform,
    label: info.label,
    deviceId: () => ipcRenderer.invoke('device-id'),
  })
}
