import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, protocol, screen, session, shell, Tray } from 'electron';
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createWriteStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getHardware } from './hardware.js';
import { applyConnectors, callConnectorTool, connectorStatus, connectorTools, isConnectorTool, stopConnectors } from './mcp.js';
import { fn, runTool, toolDefs } from './tools.js';

const here = import.meta.dirname;
const chatsDir = () => path.join(app.getPath('userData'), 'chats');
const atlasDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'atlas') : path.join(here, 'vendor', 'atlas'));
const whisperDir = () => (app.isPackaged ? path.join(process.resourcesPath, 'whisper') : path.join(here, 'vendor', 'whisper', 'bin'));

// ---------- Ollama ----------
// Themis runs its own Ollama server on a separate port, so it can switch on the integrated GPU
// (Vulkan) without touching the user's Ollama settings. Models are shared with the normal install.

const SHARED = 'http://127.0.0.1:11434';
const OWN_PORT = 11435;
const OWN = `http://127.0.0.1:${OWN_PORT}`;
/** @type {{ pid: number, accelerate: boolean } | null} */
let ownServer = null;

const isUp = async (url) => {
  try {
    return (await fetch(`${url}/api/version`, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
};

/** Stops our server and the model runner it spawned (a plain kill would orphan the runner and its RAM). */
function stopOwnServer() {
  if (ownServer) spawnSync('taskkill', ['/PID', String(ownServer.pid), '/T', '/F'], { windowsHide: true });
  else spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-NetTCPConnection -LocalPort ${OWN_PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { taskkill /PID $_.OwningProcess /T /F }`], { windowsHide: true, timeout: 15000 });
  ownServer = null;
}

/** @param {{ accelerate?: boolean, restart?: boolean }} [opts] */
async function ensureOllama(opts = {}) {
  const accelerate = opts.accelerate !== false;
  const exe = [path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Ollama', 'ollama.exe'), 'C:\\Program Files\\Ollama\\ollama.exe'].find(existsSync);
  if (exe) {
    if (opts.restart || (ownServer && ownServer.accelerate !== accelerate)) stopOwnServer();
    if (!(await isUp(OWN))) {
      const { vramGB } = await getHardware();
      const env = { ...process.env, OLLAMA_HOST: `127.0.0.1:${OWN_PORT}`, OLLAMA_ORIGINS: 'file://*', OLLAMA_KEEP_ALIVE: '30m', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1' };
      // Without a dedicated GPU, the integrated one reads prompts ~4x faster than the CPU (measured on Iris Xe).
      if (accelerate && !vramGB) Object.assign(env, { OLLAMA_VULKAN: '1', OLLAMA_IGPU_ENABLE: '1' });
      const child = spawn(exe, ['serve'], { env, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      if (child.pid) ownServer = { pid: child.pid, accelerate };
      for (let k = 0; k < 40 && !(await isUp(OWN)); k++) await new Promise((r) => setTimeout(r, 500));
    }
    if (await isUp(OWN)) return { ok: true, installed: true, url: OWN, accelerate: ownServer ? ownServer.accelerate : accelerate };
  }
  // Fallback: whatever Ollama is already running on the standard port.
  if (await isUp(SHARED)) return { ok: true, installed: true, url: SHARED, accelerate: false };
  return { ok: false, installed: Boolean(exe), url: SHARED, accelerate: false };
}

// ---------- chat history: one JSON file per conversation ----------

const chatFile = (id) => {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id)) throw new Error('bad chat id');
  return path.join(chatsDir(), `${id}.json`);
};

/** All conversations, newest first; with a query, only those whose title or messages contain it. */
async function listChats(query = '') {
  await fs.mkdir(chatsDir(), { recursive: true });
  const q = String(query).trim().toLowerCase();
  const out = [];
  for (const f of await fs.readdir(chatsDir())) {
    if (!f.endsWith('.json')) continue;
    try {
      const c = JSON.parse(await fs.readFile(path.join(chatsDir(), f), 'utf8'));
      // shortcut: reads every file on each search, add an index once someone has thousands of chats
      if (q && ![c.title, ...c.messages.map((m) => (m.role === 'tool' ? '' : m.content))].some((t) => String(t).toLowerCase().includes(q))) continue;
      out.push({ id: c.id, title: c.title, updated: c.updated, pinned: Boolean(c.pinned) });
    } catch {
      // skip a corrupt file instead of losing the whole list
    }
  }
  return out.sort((a, b) => b.updated - a.updated);
}

async function saveChat(chat) {
  await fs.mkdir(chatsDir(), { recursive: true });
  const file = chatFile(chat?.id);
  await fs.writeFile(`${file}.tmp`, JSON.stringify(chat));
  await fs.rename(`${file}.tmp`, file); // atomic: a crash mid-write keeps the old copy
}

/** Saves a conversation as a Markdown file the user picks. */
async function exportChat(id) {
  const c = JSON.parse(await fs.readFile(chatFile(id), 'utf8'));
  const name = String(c.title || 'chat').replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ').trim().slice(0, 60) || 'chat';
  const { filePath } = await dialog.showSaveDialog({ defaultPath: `${name}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] });
  if (!filePath) return false;
  const parts = c.messages.filter((m) => m.role !== 'tool' && m.content).map((m) => `## ${m.role === 'user' ? 'You' : (m.model ?? 'Themis')}\n\n${m.content}`);
  await fs.writeFile(filePath, `# ${c.title}\n\n${parts.join('\n\n')}\n`);
  return true;
}

// ---------- updates ----------

const REPO = 'andrei1000z/themis';
/** Asks GitHub for the latest release; sends nothing about the user. Null when up to date or offline. */
async function checkUpdate() {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { 'User-Agent': 'Themis' }, signal: AbortSignal.timeout(8000) });
    const { tag_name: tag, html_url: url, assets = [] } = await res.json();
    const num = (v) => String(v).replace(/^v/, '').split('.').map(Number);
    const [a, b] = [num(tag), num(app.getVersion())];
    const newer = a.length === 3 && a.every(Number.isInteger) && (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
    const exe = assets.find((x) => /\.exe$/i.test(x.name))?.browser_download_url;
    const ours = (u) => String(u).startsWith(`https://github.com/${REPO}/`);
    return newer && ours(url) ? { version: a.join('.'), url, exe: ours(exe) ? exe : null } : null;
  } catch {
    return null;
  }
}

/** Downloads the new installer, starts it silently and quits; the installer replaces this app and starts the new one. */
async function installUpdate(sender) {
  const update = await checkUpdate();
  if (!update?.exe) throw new Error('no installer in the latest release');
  const res = await fetch(update.exe, { headers: { 'User-Agent': 'Themis' } });
  if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const file = path.join(os.tmpdir(), `Themis-Setup-${update.version}.exe`);
  const out = createWriteStream(file);
  let done = 0;
  let shown = 0;
  for await (const chunk of res.body) {
    if (!out.write(chunk)) await new Promise((r) => out.once('drain', () => r(null)));
    done += chunk.length;
    if (total && done / total - shown > 0.01) sender.send('update:progress', (shown = done / total));
  }
  await new Promise((resolve, reject) => out.end((/** @type {any} */ e) => (e ? reject(e) : resolve(null))));
  if (total && done !== total) throw new Error('download cut short');
  // --force-run: start the new version after a silent install
  spawn(file, ['/S', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  quitting = true;
  setTimeout(() => app.quit(), 300);
}

// ---------- speech to text (whisper.cpp) ----------

async function transcribe(wav) {
  const buf = Buffer.from(wav);
  if (buf.length < 44 || buf.length > 60 * 2 ** 20) throw new Error('bad audio');
  const file = path.join(os.tmpdir(), `themis-${process.pid}-${Date.now()}.wav`);
  await fs.writeFile(file, buf);
  try {
    const seconds = (buf.length - 44) / 32000; // 16 kHz mono 16-bit
    // Whisper always encodes 30 s; a smaller audio context makes short clips several times faster.
    const audioCtx = Math.min(1500, Math.max(384, Math.ceil(seconds * 50) + 64));
    const dir = whisperDir();
    const threads = String(Math.max(2, Math.min(8, os.cpus().length - 2)));
    const args = ['-m', path.join(dir, 'ggml-small-q5_1.bin'), '-f', file, '-l', 'auto', '-nt', '-np', '-t', threads, '-ac', String(audioCtx)];
    const out = await new Promise((resolve, reject) =>
      execFile(path.join(dir, 'whisper-cli.exe'), args, { timeout: 180000, windowsHide: true, cwd: dir }, (err, stdout) => (err ? reject(err) : resolve(stdout))),
    );
    return String(out)
      .replace(/\[[A-Z_ ]+\]|\([a-z ]+\)/g, '') // [BLANK_AUDIO], (music) and similar non-speech tags
      .replace(/\s+/g, ' ')
      .trim();
  } finally {
    fs.rm(file, { force: true }).catch(() => {});
  }
}

// ---------- window ----------

const overlay = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e4e1ec' : '#1b1b23', height: 44 });

// ---------- memory: facts the model saved about the user ----------

const dataFile = (name) => path.join(app.getPath('userData'), name);

async function readJson(name, fallback) {
  try {
    return JSON.parse(await fs.readFile(dataFile(name), 'utf8'));
  } catch {
    return fallback; // first use, or a file broken by hand: start empty rather than fail
  }
}

async function writeJson(name, value) {
  await fs.writeFile(`${dataFile(name)}.tmp`, JSON.stringify(value, null, 1));
  await fs.rename(`${dataFile(name)}.tmp`, dataFile(name));
}

const REMEMBER = fn('remember', 'Save one lasting fact about the user (name, preferences, job, projects, people they mention) so you know it in future chats. Use it when the user tells you something worth keeping or asks you to remember. Do not save passwords, card numbers or anything secret.', { fact: { type: 'string', description: 'The fact, as a short sentence, e.g. "The user is called Ana and studies law."' } }, ['fact']);

async function remember(fact) {
  const text = String(fact ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!text) return { error: 'empty fact' };
  const list = await readJson('memory.json', []);
  if (!list.some((m) => m.text.toLowerCase() === text.toLowerCase())) list.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text, at: Date.now() });
  await writeJson('memory.json', list.slice(-200)); // shortcut: keeps the newest 200, ask the model to merge facts if people hit it
  return { saved: text };
}

// ---------- connectors (MCP servers the user added) ----------

const cleanConnectors = (list) =>
  (Array.isArray(list) ? list : []).slice(0, 20).map((c) => ({ name: String(c?.name ?? '').trim().slice(0, 40) || 'connector', command: String(c?.command ?? '').trim().slice(0, 1000), enabled: c?.enabled !== false }));

async function saveConnectors(list) {
  const clean = cleanConnectors(list);
  await writeJson('connectors.json', clean);
  await applyConnectors(clean);
  return connectorStatus(clean);
}

// ---------- artifacts: pages, slides and drawings from answers, shown in a sandboxed frame ----------

const artifacts = new Map();
// What a page from a model may do: run its own scripts and load libraries, fonts and pictures over https, but not call out with fetch.
const ARTIFACT_CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:";

function putArtifact(html) {
  const id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  artifacts.set(id, String(html));
  if (artifacts.size > 30) artifacts.delete(artifacts.keys().next().value); // only the recent ones can still be on screen
  return `artifact://${id}/`;
}

async function saveArtifact(html, name) {
  const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: `${String(name || 'themis').replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 60) || 'themis'}.html`, filters: [{ name: 'Web page', extensions: ['html'] }] });
  if (canceled || !filePath) return false;
  await fs.writeFile(filePath, String(html));
  return true;
}

async function openArtifactInBrowser(html) {
  const file = path.join(os.tmpdir(), `themis-${Date.now().toString(36)}.html`);
  await fs.writeFile(file, String(html));
  return shell.openPath(file);
}

protocol.registerSchemesAsPrivileged([{ scheme: 'artifact', privileges: { standard: true, secure: true } }]);

const boundsFile = () => path.join(app.getPath('userData'), 'window.json');

/** Where the window was last time, if that spot is still on a connected screen. */
function savedBounds() {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), 'utf8'));
    const area = screen.getDisplayMatching(b).workArea;
    const visible = b.x < area.x + area.width - 100 && b.x + b.width > area.x + 100 && b.y >= area.y - 10 && b.y < area.y + area.height - 60;
    return visible ? b : {};
  } catch {
    return {}; // first launch
  }
}

// ---------- background: tray icon, start with Windows ----------

let quitting = false;
let background = true; // closing the window hides it; scheduled tasks keep running
/** @type {Tray | null} */
let tray = null;

function showWindow() {
  const [win] = BrowserWindow.getAllWindows();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function makeTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(here, 'build', 'icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Themis');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Themis', click: showWindow }, { type: 'separator' }, { label: 'Quit', click: () => ((quitting = true), app.quit()) }]));
  tray.on('click', showWindow);
}

function createWindow() {
  const saved = savedBounds();
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    ...saved,
    minWidth: 560,
    minHeight: 520,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121218' : '#fbf8ff',
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.removeMenu();
  if (saved.maximized) win.maximize();
  // started by Windows at login: stay in the tray until clicked
  win.once('ready-to-show', () => !process.argv.includes('--hidden') && win.show());
  win.on('close', (e) => {
    if (quitting || !background) return;
    e.preventDefault();
    win.hide();
    tray?.displayBalloon({ title: 'Themis', content: 'Themis keeps running here, so scheduled tasks still run. Right-click the icon to quit.', iconType: 'info', noSound: true });
  });
  // saved at the end of every move or resize: 'close' does not fire on every way the app can end
  const remember = () => writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
  for (const event of ['resized', 'moved', 'maximize', 'unmaximize']) win.on(/** @type {any} */ (event), remember);
  nativeTheme.on('updated', () => !win.isDestroyed() && win.setTitleBarOverlay(overlay()));
  // The app never navigates; links from model answers open in the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // a reload (the language switch) is allowed
  win.webContents.on('will-navigate', (e, url) => url !== win.webContents.getURL() && e.preventDefault());
  win.loadFile(path.join(here, 'renderer', 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => (quitting = true));
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
    ipcMain.handle('hw:get', () => getHardware());
    ipcMain.handle('ollama:ensure', (_e, opts) => ensureOllama({ accelerate: opts?.accelerate, restart: opts?.restart === true }));
    ipcMain.handle('tools:defs', (_e, groups) => {
      const g = Array.isArray(groups) ? groups : [];
      return [...toolDefs(g), ...(g.includes('memory') ? [REMEMBER] : []), ...(g.includes('connectors') ? connectorTools() : [])];
    });
    ipcMain.handle('tools:run', (_e, name, args, opts) => {
      const n = String(name);
      if (n === 'remember') return remember(args?.fact);
      if (isConnectorTool(n)) return callConnectorTool(n, args);
      return runTool(n, args, { effort: opts?.effort });
    });
    ipcMain.handle('win:focus', showWindow);
    ipcMain.handle('app:background', (_e, on) => void (background = on !== false));
    ipcMain.handle('app:login', (_e, on) => {
      if (typeof on === 'boolean') app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
      return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
    });
    ipcMain.handle('update:install', (e) => installUpdate(e.sender));
    ipcMain.handle('memory:list', () => readJson('memory.json', []));
    ipcMain.handle('memory:add', (_e, text) => remember(text));
    ipcMain.handle('memory:delete', async (_e, id) => writeJson('memory.json', (await readJson('memory.json', [])).filter((m) => m.id !== id)));
    ipcMain.handle('memory:clear', () => writeJson('memory.json', []));
    ipcMain.handle('connectors:list', async () => connectorStatus(cleanConnectors(await readJson('connectors.json', []))));
    ipcMain.handle('connectors:save', (_e, list) => saveConnectors(list));
    ipcMain.handle('artifact:put', (_e, html) => putArtifact(html));
    ipcMain.handle('artifact:save', (_e, html, name) => saveArtifact(html, name));
    ipcMain.handle('artifact:browser', (_e, html) => openArtifactInBrowser(html));
    protocol.handle('artifact', (req) => {
      const html = artifacts.get(new URL(req.url).hostname);
      return new Response(html ?? '', { status: html == null ? 404 : 200, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': ARTIFACT_CSP } });
    });
    readJson('connectors.json', []).then((list) => applyConnectors(cleanConnectors(list))); // in the background: a slow npx must not hold up the window
    ipcMain.handle('chats:list', (_e, query) => listChats(query));
    ipcMain.handle('chats:export', (_e, id) => exportChat(id));
    ipcMain.handle('chats:folder', () => shell.openPath(chatsDir()));
    ipcMain.handle('app:info', async () => ({ version: app.getVersion(), update: await checkUpdate() }));
    ipcMain.handle('zoom:set', (e, factor) => e.sender.setZoomFactor(Math.min(1.5, Math.max(0.7, Number(factor) || 1))));
    ipcMain.handle('theme:set', (_e, theme) => void (nativeTheme.themeSource = ['light', 'dark'].includes(theme) ? theme : 'system'));
    ipcMain.handle('chats:get', async (_e, id) => JSON.parse(await fs.readFile(chatFile(id), 'utf8')));
    ipcMain.handle('chats:save', (_e, chat) => saveChat(chat));
    ipcMain.handle('chats:delete', (_e, id) => fs.rm(chatFile(id), { force: true }));
    ipcMain.handle('stt:transcribe', (_e, wav) => transcribe(wav));
    // Atlas 1, our own model, runs in its own process (see atlas.js): this same binary in plain Node mode,
    // an ordinary child process outside Chromium's sandbox and scheduling. It exits by itself when its stdin (this app) goes away.
    if (existsSync(path.join(atlasDir(), 'atlas1.bin'))) {
      spawn(process.execPath, [path.join(here, 'atlas.js'), '--serve', atlasDir()], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    }
    createWindow();
    makeTray();
  });
  app.on('window-all-closed', () => app.quit());
  // Always: after a crash or forced update the server may be one we no longer hold a handle to.
  app.on('will-quit', () => (stopOwnServer(), stopConnectors()));
}
