const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('hblDesktop', {
  isDesktop: true,
  platform: process.platform,
});
