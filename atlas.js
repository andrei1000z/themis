// Atlas 1 engine: runs our own 47M-parameter model in plain JavaScript and serves it with the same
// chat API shape as Ollama, so the app talks to it like to any other model. Mirrors atlas/model.py
// and atlas/chatfmt.py; test/themis.test.js checks the numbers against PyTorch.
// The matrix-vector product, where nearly all the time goes, is a small WebAssembly SIMD routine.
// shortcut: one thread; helper threads were tried and their hand-offs cost more than they saved at this size.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export const ATLAS_PORT = 11436;
const EOT = 0;
const USER = 1;
const ASSISTANT = 2;
const END = 3;
const SPECIALS = ['<|endoftext|>', '<|user|>', '<|assistant|>', '<|end|>', '<|system|>', '<|pad|>'];
const MAX_CTX = 1024; // trained window is 2048; half of it keeps the key/value cache at ~50 MB

// ---------- tokenizer (byte-level BPE, numbers cut into groups of at most 2 digits) ----------

const FIX = { ş: 'ș', Ş: 'Ș', ţ: 'ț', Ţ: 'Ț', '\u00a0': ' ', '\u202f': ' ', '\u2011': '-', '\u200b': '', '\ufeff': '', '\u00ad': '', '\r': '' };

export function normalize(text) {
  text = text.normalize('NFC').replace(/[şŞţŢ\u00a0\u202f\u2011\u200b\ufeff\u00ad\r]/g, (c) => FIX[c]);
  // user text must never inject control tokens, not even nested ones such as "<|us<|end|>er|>"
  while (SPECIALS.some((s) => text.includes(s))) for (const s of SPECIALS) text = text.replaceAll(s, '');
  return text.trim();
}

export function makeTokenizer(json) {
  // GPT-2's byte <-> printable character table
  const byteChar = [];
  for (let b = 0, n = 0; b < 256; b++) byteChar.push(String.fromCharCode((b >= 33 && b <= 126) || (b >= 161 && b <= 172) || b >= 174 ? b : 256 + n++));
  const charByte = new Map(byteChar.map((c, b) => [c, b]));
  const vocab = new Map(Object.entries(json.model.vocab));
  const rank = new Map(json.model.merges.map((m, i) => [typeof m === 'string' ? m : m.join(' '), i]));
  const idBytes = [];
  for (const [token, id] of vocab) idBytes[id] = Uint8Array.from(token, (c) => charByte.get(c) ?? 63);
  const words = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;
  const cache = new Map();
  const utf8 = new TextEncoder();

  function bpe(word) {
    let ids = cache.get(word);
    if (ids) return ids;
    let parts = Array.from(utf8.encode(word), (b) => byteChar[b]);
    for (;;) {
      let best = Infinity;
      let at = -1;
      for (let i = 0; i < parts.length - 1; i++) {
        const r = rank.get(`${parts[i]} ${parts[i + 1]}`);
        if (r !== undefined && r < best) [best, at] = [r, i];
      }
      if (at < 0) break;
      const [a, b] = [parts[at], parts[at + 1]];
      const next = [];
      for (let i = 0; i < parts.length; i++) {
        if (parts[i] === a && parts[i + 1] === b) next.push(a + b), i++;
        else next.push(parts[i]);
      }
      parts = next;
    }
    ids = parts.map((p) => vocab.get(p));
    if (cache.size < 50000) cache.set(word, ids);
    return ids;
  }

  return {
    /** @returns {number[]} */
    encode: (text) =>
      text
        .split(/([0-9]{1,2})/)
        .flatMap((piece) => piece.match(words) ?? [])
        .flatMap(bpe),
    bytes: (id) => idBytes[id] ?? new Uint8Array(),
  };
}

/** Token ids that make the model write the next assistant turn. System and tool messages are skipped: Atlas was trained without them. */
export function chatIds(tok, messages) {
  const ids = [EOT];
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    ids.push(m.role === 'user' ? USER : ASSISTANT, ...tok.encode(normalize(String(m.content ?? ''))), END);
  }
  ids.push(ASSISTANT);
  return ids;
}

// ---------- model ----------

export function loadModel(dir) {
  const { cfg, tensors } = JSON.parse(fs.readFileSync(path.join(dir, 'atlas1.json'), 'utf8'));
  const raw = fs.readFileSync(path.join(dir, 'atlas1.bin'));
  const { dim, n_layers: layers, n_heads: heads, hidden_dim: hidden, vocab_size: vocab } = cfg;
  // weights and activations live in the WebAssembly memory, where the SIMD routine reads and writes them
  const floats = raw.byteLength / 2 + 7 * dim + 2 * hidden + vocab;
  const mem = new WebAssembly.Memory({ initial: Math.ceil((floats * 4) / 65536) });
  const all = new Float32Array(mem.buffer);
  all.set(new Float16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2));
  const { matvec } = /** @type {any} */ (new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(MATVEC_WASM, 'base64')), { env: { mem } }).exports);
  const w = {};
  let at = 0;
  for (const t of tensors) {
    const n = t.shape.reduce((a, b) => a * b, 1);
    w[t.name] = all.subarray(at, at + n);
    at += n;
  }
  const hd = dim / heads;
  const vec = (n) => all.subarray(at, (at += n)); // scratch vectors sit right after the weights
  return {
    matvec: (W, x, out, rows, cols) => matvec(W.byteOffset, x.byteOffset, out.byteOffset, rows, cols),
    dim, heads, hd, hidden, vocab,
    emb: w['tok_emb.weight'],
    norm: w['norm.weight'],
    theta: Float64Array.from({ length: hd / 2 }, (_, i) => 10000 ** ((-2 * i) / hd)),
    blocks: Array.from({ length: layers }, (_, i) => {
      const p = (name) => w[`blocks.${i}.${name}.weight`];
      return { n1: p('n1'), qkv: p('attn.qkv'), proj: p('attn.proj'), n2: p('n2'), w1: p('mlp.w1'), w2: p('mlp.w2'), w3: p('mlp.w3'), k: new Float32Array(MAX_CTX * dim), v: new Float32Array(MAX_CTX * dim) };
    }),
    x: vec(dim), h: vec(dim), t: vec(dim), y: vec(dim), qkv: vec(3 * dim), a: vec(hidden), g: vec(hidden), logits: vec(vocab),
    att: new Float64Array(MAX_CTX),
    cached: /** @type {number[]} */ ([]), // tokens whose keys/values are already in the cache
  };
}

// scripts/matvec.wat compiled (see scripts/build-wasm.js): matvec(W, x, out, rows, cols) on byte offsets
const MATVEC_WASM =
  'AGFzbQEAAAABCQFgBX9/f39/AAIMAQNlbnYDbWVtAgABAwIBAAcKAQZtYXR2ZWMAAAq3AgG0AgICfwR7IARBAnQhBgJAA0AgA0UNAf0MAAAAAAAAAAAAAAAAAAAAACEH/QwAAAAAAAAAAAAAAAAAAAAAIQj9DAAAAAAAAAAAAAAAAAAAAAAhCf0MAAAAAAAAAAAAAAAAAAAAACEKQQAhBQNAIAcgACAFav0ABAAgASAFav0ABAD95gH95AEhByAIIAAgBWr9AAQQIAEgBWr9AAQQ/eYB/eQBIQggCSAAIAVq/QAEICABIAVq/QAEIP3mAf3kASEJIAogACAFav0ABDAgASAFav0ABDD95gH95AEhCiAFQcAAaiEFIAUgBkkNAAsgByAI/eQBIAkgCv3kAf3kASEHIAIgB/0fACAH/R8BkiAH/R8CIAf9HwOSkjgCACAAIAZqIQAgAkEEaiECIANBAWshAwwACwsL';

function rmsNorm(x, weight, out) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  const r = 1 / Math.sqrt(s / x.length + 1e-6);
  for (let i = 0; i < x.length; i++) out[i] = x[i] * r * weight[i];
}

/** Rotary position, then unit RMS (QK-norm), on one head's slice in place. */
function rotate(v, from, hd, pos, theta) {
  let s = 0;
  for (let i = 0; i < hd; i += 2) {
    const ang = pos * theta[i / 2];
    const c = Math.cos(ang);
    const sn = Math.sin(ang);
    const x1 = v[from + i];
    const x2 = v[from + i + 1];
    v[from + i] = x1 * c - x2 * sn;
    v[from + i + 1] = x1 * sn + x2 * c;
    s += v[from + i] ** 2 + v[from + i + 1] ** 2;
  }
  const r = 1 / Math.sqrt(s / hd + 1e-6);
  for (let i = 0; i < hd; i++) v[from + i] *= r;
}

/** Feeds one token at position `pos`; fills m.logits when asked. */
function step(m, token, pos, wantLogits) {
  const { dim, heads, hd, hidden, x, h, t, y, qkv, a, g, att } = m;
  x.set(m.emb.subarray(token * dim, (token + 1) * dim));
  const scale = 1 / Math.sqrt(hd);
  for (const b of m.blocks) {
    rmsNorm(x, b.n1, h);
    m.matvec(b.qkv, h, qkv, 3 * dim, dim);
    for (let hI = 0; hI < heads; hI++) {
      rotate(qkv, hI * hd, hd, pos, m.theta);
      rotate(qkv, dim + hI * hd, hd, pos, m.theta);
    }
    b.k.set(qkv.subarray(dim, 2 * dim), pos * dim);
    b.v.set(qkv.subarray(2 * dim), pos * dim);
    for (let hI = 0; hI < heads; hI++) {
      const off = hI * hd;
      let max = -Infinity;
      for (let j = 0; j <= pos; j++) {
        let s = 0;
        for (let d = 0, kj = j * dim + off; d < hd; d++) s += qkv[off + d] * b.k[kj + d];
        att[j] = s * scale;
        if (att[j] > max) max = att[j];
      }
      let sum = 0;
      for (let j = 0; j <= pos; j++) sum += att[j] = Math.exp(att[j] - max);
      for (let d = 0; d < hd; d++) y[off + d] = 0;
      for (let j = 0; j <= pos; j++) {
        const p = att[j] / sum;
        for (let d = 0, vj = j * dim + off; d < hd; d++) y[off + d] += p * b.v[vj + d];
      }
    }
    m.matvec(b.proj, y, t, dim, dim);
    for (let i = 0; i < dim; i++) x[i] += t[i];
    rmsNorm(x, b.n2, h);
    m.matvec(b.w1, h, a, hidden, dim);
    m.matvec(b.w3, h, g, hidden, dim);
    for (let i = 0; i < hidden; i++) a[i] = (a[i] / (1 + Math.exp(-a[i]))) * g[i];
    m.matvec(b.w2, a, t, dim, hidden);
    for (let i = 0; i < dim; i++) x[i] += t[i];
  }
  if (!wantLogits) return;
  rmsNorm(x, m.norm, h);
  m.matvec(m.emb, h, m.logits, m.vocab, dim);
}

function sample(logits, recent, o, banned = []) {
  const l = Float32Array.from(logits);
  for (const id of banned) l[id] = -Infinity;
  if (o.repPenalty !== 1) for (const id of new Set(recent)) if (id !== EOT && id !== USER && id !== END) l[id] = l[id] > 0 ? l[id] / o.repPenalty : l[id] * o.repPenalty;
  if (o.temperature <= 0) return l.reduce((best, v, i) => (v > l[best] ? i : best), 0);
  // the topK best ids, best first, in one pass (sorting all 16k logits cost more than the model's own math)
  const top = [];
  for (let id = 0; id < l.length; id++) {
    if (top.length === o.topK && l[id] <= l[top[top.length - 1]]) continue;
    let at = top.length < o.topK ? top.length : top.length - 1;
    for (; at > 0 && l[top[at - 1]] < l[id]; at--) top[at] = top[at - 1];
    top[at] = id;
  }
  const probs = top.map((id) => Math.exp((l[id] - l[top[0]]) / o.temperature));
  const total = probs.reduce((p, q) => p + q, 0);
  // nucleus: keep tokens until the ones before already hold topP of the mass (the best one always stays)
  let keep = 0;
  for (let mass = 0; keep < probs.length && mass <= o.topP; keep++) mass += probs[keep] / total;
  let r = Math.random() * probs.slice(0, keep).reduce((p, q) => p + q, 0);
  for (let i = 0; i < keep; i++) if ((r -= probs[i]) <= 0) return top[i];
  return top[0];
}

/** Ids that would repeat an n-gram already in `said` (the small model loops on lists: "activist civic, activist civic, ..."). */
export function repeats(said, n) {
  if (!n || said.length < n) return [];
  const tail = said.slice(-(n - 1)).join();
  const out = [];
  for (let i = 0; i + n <= said.length; i++) if (said.slice(i, i + n - 1).join() === tail) out.push(said[i + n - 1]);
  return out;
}

/**
 * Yields the new token ids one by one. Reuses the cached prefix of the previous call, so a growing
 * conversation only pays for its new part.
 */
export function* generate(m, ids, opts = {}) {
  const o = { maxNew: 300, temperature: 0.4, topK: 40, topP: 0.9, repPenalty: 1.1, noRepeat: 3, ...opts };
  o.maxNew = Math.min(opts.maxNew ?? 300, MAX_CTX / 2); // an explicit undefined must not erase the default
  ids = ids.slice(-(MAX_CTX - o.maxNew));
  let pos = 0;
  while (pos < ids.length - 1 && m.cached[pos] === ids[pos]) pos++;
  m.cached.length = pos;
  for (; pos < ids.length; pos++) {
    step(m, ids[pos], pos, pos === ids.length - 1);
    m.cached.push(ids[pos]);
    if (pos % 8 === 7) yield -1; // lets the caller breathe (and stop) while a long prompt is read
  }
  const seen = [...ids];
  const said = []; // this answer only: the prompt may quote the same words many times
  for (let n = 0; n < o.maxNew; n++) {
    const next = sample(m.logits, seen.slice(-64), o, repeats(said, o.noRepeat));
    if (next === EOT || next === USER || next === END) return;
    yield next;
    seen.push(next);
    said.push(next);
    step(m, next, pos++, true);
    m.cached.push(next);
  }
}

// ---------- server (the subset of Ollama's API the app uses) ----------

export function serve(dir, port = ATLAS_PORT) {
  let tok;
  let model;
  let turn = 0; // a newer request cancels the one still generating
  const server = http.createServer(async (req, res) => {
    // only the app's own window (file:// origin) or local tools may call; web pages may not
    if (/^https?:/i.test(req.headers.origin ?? '')) return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.url === '/api/version') return res.end(JSON.stringify({ version: 'atlas-1' }));
    if (req.method !== 'POST' || req.url !== '/api/chat') return res.writeHead(req.method === 'OPTIONS' ? 204 : 404).end();
    try {
      let body = '';
      for await (const chunk of req) if ((body += chunk).length > 4e6) throw new Error('request too large');
      const { messages = [], stream = true, options = {} } = JSON.parse(body);
      tok ??= makeTokenizer(JSON.parse(fs.readFileSync(path.join(dir, 'tokenizer.json'), 'utf8')));
      model ??= loadModel(dir);
      const mine = ++turn;
      const decoder = new TextDecoder();
      let started = 0n; // set at the first new token, so the speed shown is writing speed
      let count = 0;
      let text = '';
      res.setHeader('Content-Type', 'application/x-ndjson');
      for (const id of generate(model, chatIds(tok, messages), { maxNew: options.num_predict, ...(options.temperature ? { temperature: Math.min(options.temperature, 0.8) } : {}) })) {
        if (id >= 0) {
          started ||= process.hrtime.bigint();
          count++;
          const piece = decoder.decode(tok.bytes(id), { stream: true });
          text += piece;
          if (stream && piece) res.write(`${JSON.stringify({ message: { role: 'assistant', content: count === 1 ? piece.trimStart() : piece }, done: false })}\n`);
        }
        await new Promise((r) => setImmediate(r));
        if (mine !== turn || res.destroyed) return res.end();
      }
      const stats = { done: true, eval_count: count, eval_duration: started ? Number(process.hrtime.bigint() - started) : 0 };
      res.end(`${JSON.stringify(stream ? stats : { message: { role: 'assistant', content: text.trim() }, ...stats })}\n`);
    } catch (e) {
      if (!res.headersSent) res.writeHead(500);
      res.end(JSON.stringify({ error: String(e.message ?? e) }));
    }
  });
  server.on('error', () => process.exit(0)); // port taken: another Themis already serves Atlas
  return server.listen(port, '127.0.0.1');
}

// Started by main.js as `atlas.js --serve <weights folder>`; quits when the app that holds its stdin is gone.
if (process.argv[2] === '--serve') {
  serve(process.argv[3]);
  process.stdin.on('end', () => process.exit(0)).on('error', () => process.exit(0)).resume();
}
