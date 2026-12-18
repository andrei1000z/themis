// Renders build/icon.png (512 px) from an SVG with Electron itself, so no image tool is needed.
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4c4ee0"/><stop offset="1" stop-color="#b4418a"/></linearGradient></defs>
  <path fill="url(#g)" d="M256 20c70 0 118 26 160 68s76 98 76 168-34 126-76 168-90 68-160 68-118-26-160-68S20 326 20 256 54 130 96 88s90-68 160-68z"/>
  <g color="#fff" transform="translate(256 256) scale(0.86) translate(-256 -256)"><g fill="none" stroke="currentColor" stroke-width="22"><ellipse cx="256" cy="256" rx="178" ry="68"/><ellipse cx="256" cy="256" rx="178" ry="68" transform="rotate(60 256 256)"/><ellipse cx="256" cy="256" rx="178" ry="68" transform="rotate(120 256 256)"/></g><circle cx="256" cy="256" r="34" fill="currentColor"/></g>
</svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html,<body style="margin:0;overflow:hidden">${encodeURIComponent(svg)}`);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage();
  const out = path.join(import.meta.dirname, '..', 'build', 'icon.png');
  await fs.writeFile(out, image.resize({ width: 512, height: 512 }).toPNG());
  console.log('wrote', out, image.getSize());
  app.quit();
});
