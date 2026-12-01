const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  chooseProjectDirectory: () => ipcRenderer.invoke('workspace:choose-directory'),
});
