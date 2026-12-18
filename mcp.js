// MCP (Model Context Protocol) connectors over stdio: each one is a program Themis starts, speaking
// newline-delimited JSON-RPC 2.0. Its tools are offered to the model as `<connector>__<tool>`.
import { spawn, spawnSync } from 'node:child_process';

const PROTOCOL = '2025-06-18';
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || 'mcp';

export class McpServer {
  /** @param {string} name @param {string} command a full command line, run through the shell (npx, uvx, node ...) */
  constructor(name, command) {
    this.name = name;
    this.command = command;
    /** @type {any[]} */
    this.tools = [];
    this.log = '';
    this.closed = false;
    this.nextId = 1;
    /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
    this.pending = new Map();
  }

  async start(ms = 45000) {
    this.proc = spawn(this.command, { shell: true, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      buf += chunk;
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue; // a server that prints a banner on stdout: skip the line
        }
        const waiting = msg.id != null ? this.pending.get(msg.id) : null;
        if (!waiting) continue; // notifications and server requests are not used
        this.pending.delete(msg.id);
        if (msg.error) waiting.reject(new Error(msg.error.message ?? 'error'));
        else waiting.resolve(msg.result ?? {});
      }
    });
    this.proc.stderr.on('data', (d) => (this.log = (this.log + d).slice(-1500)));
    const die = (why) => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error(`${why}${this.log ? `: ${this.log.trim().split('\n').at(-1)}` : ''}`));
      this.pending.clear();
    };
    this.proc.on('error', (e) => die(e.message));
    this.proc.on('exit', (code) => die(`stopped (exit code ${code})`));
    await this.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'Themis', version: '1' } }, ms);
    this.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    // shortcut: reads only the first page of tools (no nextCursor), enough for every common server
    this.tools = (await this.request('tools/list', {}, ms)).tools ?? [];
    return this;
  }

  send(msg) {
    this.proc?.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  /** @returns {Promise<any>} */
  request(method, params, ms = 60000) {
    if (this.closed) return Promise.reject(new Error('connector is not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => (this.pending.delete(id), reject(new Error(`no answer to ${method} in ${ms / 1000} s`))), ms);
      this.pending.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  /** Runs one tool. Never throws: the model gets the error as text. */
  async call(tool, args) {
    try {
      const r = await this.request('tools/call', { name: tool, arguments: args ?? {} }, 120000);
      const text = (r.content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n') || JSON.stringify(r.structuredContent ?? {});
      return r.isError ? { error: text.slice(0, 2000) } : { text: text.slice(0, 8000) };
    } catch (e) {
      return { error: String(e.message ?? e) };
    }
  }

  stop() {
    this.closed = true;
    const pid = this.proc?.pid;
    if (!pid || this.proc.exitCode != null) return;
    // the shell wrapper has the real server as a child: end the whole tree
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    else this.proc.kill();
  }
}

/** Connector name -> its running server, or the error that stopped it from starting. */
const running = new Map();

/**
 * Starts the enabled connectors and stops the rest; a connector whose command did not change keeps running.
 * @param {{ name: string, command: string, enabled: boolean }[]} list
 */
export async function applyConnectors(list) {
  const wanted = new Map(list.filter((c) => c.enabled && c.command.trim()).map((c) => [slug(c.name), c]));
  for (const [key, entry] of running) {
    if (wanted.get(key)?.command === entry.command) continue;
    entry.server?.stop();
    running.delete(key);
  }
  await Promise.all(
    [...wanted].map(async ([key, c]) => {
      if (running.has(key)) return;
      const entry = { command: c.command, server: /** @type {McpServer | null} */ (null), error: '' };
      running.set(key, entry);
      const server = new McpServer(c.name, c.command);
      try {
        entry.server = await server.start();
      } catch (e) {
        server.stop();
        entry.error = String(e.message ?? e);
      }
    }),
  );
}

export const stopConnectors = () => applyConnectors([]);

/** What the settings screen shows for each configured connector. */
export function connectorStatus(list) {
  return list.map((c) => {
    const entry = running.get(slug(c.name));
    const live = entry?.server && !entry.server.closed;
    return { ...c, state: !c.enabled ? 'off' : live ? 'on' : entry?.error || entry?.server?.closed ? 'error' : 'starting', tools: live ? entry.server.tools.map((t) => t.name) : [], error: entry?.error || (entry?.server?.closed ? entry.server.log.trim().split('\n').at(-1) || 'stopped' : '') };
  });
}

/** Tool definitions in Ollama's format for every running connector. */
export function connectorTools() {
  const out = [];
  for (const [key, entry] of running) {
    if (!entry.server || entry.server.closed) continue;
    for (const t of entry.server.tools) {
      const parameters = t.inputSchema?.type === 'object' ? t.inputSchema : { type: 'object', properties: {} };
      out.push({ type: 'function', function: { name: `${key}__${t.name}`.slice(0, 64), description: `[${entry.server.name}] ${t.description ?? t.name}`.slice(0, 1000), parameters } });
    }
  }
  return out;
}

export const isConnectorTool = (name) => /^[a-z0-9_]+__/.test(name) && running.has(name.slice(0, name.indexOf('__')));

export async function callConnectorTool(name, args) {
  const entry = running.get(name.slice(0, name.indexOf('__')));
  if (!entry?.server) return { error: 'connector is not running' };
  const tool = entry.server.tools.find((t) => `${slug(entry.server.name)}__${t.name}`.slice(0, 64) === name);
  return tool ? entry.server.call(tool.name, args) : { error: `unknown tool ${name}` };
}
