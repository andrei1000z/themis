import os from 'node:os';
import { execFile } from 'node:child_process';

// Driver registry keys hold the real VRAM size (Win32_VideoController.AdapterRAM caps at 4 GB).
const PS_GPUS =
  "$r = Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | " +
  "Where-Object { $_.DriverDesc } | ForEach-Object { [pscustomobject]@{ name = $_.DriverDesc; vram = [double]$_.'HardwareInformation.qwMemorySize' } }; ConvertTo-Json @($r) -Compress";

const INTEGRATED = /intel.*(uhd|iris|hd graphics)|radeon\(tm\) graphics|microsoft basic|virtual|remote/i;

export async function getHardware() {
  /** @type {{ name: string, vram: number }[]} */
  let gpus = [];
  try {
    const out = await new Promise((resolve, reject) =>
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_GPUS], { timeout: 15000, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout))),
    );
    gpus = JSON.parse(String(out).trim() || '[]');
  } catch {
    // no GPU info: recommendations fall back to RAM only
  }
  const dedicated = gpus.filter((g) => !INTEGRATED.test(g.name) && g.vram >= 2 * 2 ** 30).sort((a, b) => b.vram - a.vram)[0];
  return {
    ramGB: os.totalmem() / 2 ** 30,
    cpu: os.cpus()[0]?.model.trim() ?? 'CPU',
    threads: os.cpus().length,
    gpu: (dedicated ?? gpus[0])?.name ?? null,
    vramGB: dedicated ? dedicated.vram / 2 ** 30 : 0,
  };
}
