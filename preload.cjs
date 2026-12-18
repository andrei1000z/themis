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
  focus: call('win:focus'),
  setBackground: call('app:background'),
  startWithWindows: call('app:login'),
  update: { install: call('update:install'), onProgress: (cb) => ipcRenderer.on('update:progress', (_e, v) => cb(v)) },
  memory: { list: call('memory:list'), add: call('memory:add'), remove: call('memory:delete'), clear: call('memory:clear') },
  connectors: { list: call('connectors:list'), save: call('connectors:save') },
  artifact: { put: call('artifact:put'), save: call('artifact:save'), browser: call('artifact:browser') },
});
