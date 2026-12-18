const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('themis', {
  hardware: call('hw:get'),
  ensureOllama: call('ollama:ensure'),
  toolDefs: call('tools:defs'),
  runTool: call('tools:run'),
  listChats: call('chats:list'),
  getChat: call('chats:get'),
  saveChat: call('chats:save'),
  deleteChat: call('chats:delete'),
  transcribe: call('stt:transcribe'),
  exportChat: call('chats:export'),
  openChatsFolder: call('chats:folder'),
  appInfo: call('app:info'),
  setTheme: call('theme:set'),
  setZoom: call('zoom:set'),
});
