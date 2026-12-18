// Renders build/icon.png (512 px) from an SVG with Electron itself, so no image tool is needed.
import { app, BrowserWindow } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <circle cx="256" cy="256" r="244" fill="#2b2e3a"/>
  <g color="#9feaf9" transform="translate(256 256) scale(0.92) translate(-256 -256)"><g fill="none" stroke="currentColor" stroke-width="13"><ellipse cx="256" cy="256" rx="178" ry="68"/><ellipse cx="256" cy="256" rx="178" ry="68" transform="rotate(60 256 256)"/><ellipse cx="256" cy="256" rx="178" ry="68" transform="rotate(120 256 256)"/></g><g fill="currentColor"><circle cx="256" cy="256" r="22"/><circle cx="78" cy="256" r="17"/><circle cx="345" cy="410" r="17"/><circle cx="345" cy="102" r="17"/></g></g>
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
