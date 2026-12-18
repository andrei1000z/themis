// Tools the model can call. Pure Node (no Electron imports) so `node --test` can run them.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// ---------- calculator: a small recursive-descent parser, never eval ----------

const fact = (n) => {
  if (!Number.isInteger(n) || n < 0 || n > 170) throw new Error('factorial needs an integer between 0 and 170');
  let r = 1;
  for (let k = 2; k <= n; k++) r *= k;
  return r;
};
const FUNCS = {
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log2: Math.log2,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d, floor: Math.floor, ceil: Math.ceil,
  min: Math.min, max: Math.max, pow: Math.pow, mod: (a, b) => a % b,
};
const CONSTS = { pi: Math.PI, e: Math.E };

/** @param {string} input */
export function calculate(input) {
  const s = String(input).replace(/\s+/g, '').replace(/[×·]|(?<=[\d)])x(?=[\d(])/g, '*').replace(/[÷:]/g, '/').replace(/\*\*/g, '^').replace(/−/g, '-');
  if (!s || s.length > 500) throw new Error('empty or too long expression');
  let i = 0;
  const eat = (c) => (s[i] === c ? (i++, true) : false);
  const expr = () => {
    let v = term();
    for (;;) {
      if (eat('+')) v += term();
      else if (eat('-')) v -= term();
      else return v;
    }
  };
  const term = () => {
    let v = unary();
    for (;;) {
      if (eat('*')) v *= unary();
      else if (eat('/')) v /= unary();
      else return v;
    }
  };
  const unary = () => (eat('-') ? -unary() : eat('+') ? unary() : power());
  const power = () => {
    const b = postfix();
    return eat('^') ? Math.pow(b, unary()) : b;
  };
  const postfix = () => {
    let v = atom();
    for (;;) {
      if (eat('%')) v /= 100;
      else if (eat('!')) v = fact(v);
      else return v;
    }
  };
  const atom = () => {
    if (eat('(')) {
      const v = expr();
      if (!eat(')')) throw new Error('missing )');
      return v;
    }
    const rest = s.slice(i);
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(rest);
    if (num) {
      i += num[0].length;
      return parseFloat(num[0]);
    }
    const id = /^[a-z_]\w*/i.exec(rest);
    if (!id) throw new Error(`unexpected "${s[i] ?? 'end'}"`);
    i += id[0].length;
    const name = id[0].toLowerCase();
    if (eat('(')) {
      const args = [];
      if (!eat(')')) {
        do args.push(expr());
        while (eat(','));
        if (!eat(')')) throw new Error('missing )');
      }
      if (!Object.hasOwn(FUNCS, name)) throw new Error(`unknown function ${name}`);
      return FUNCS[name](...args);
    }
    if (!Object.hasOwn(CONSTS, name)) throw new Error(`unknown name ${name}`);
    return CONSTS[name];
  };
  const v = expr();
  if (i < s.length) throw new Error(`unexpected "${s[i]}"`);
  if (!Number.isFinite(v)) throw new Error('result is not a finite number');
  return Number(v.toPrecision(12));
}

// ---------- web ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»' };
const decode = (s) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
// Matches a whole tag even when attribute values contain ">" (Wikipedia does that).
const TAG = /<\/?[a-zA-Z!](?:[^>"']|"[^"]*"|'[^']*')*>/g;
const stripTags = (s) => decode(s.replace(TAG, '')).replace(/\s+/g, ' ').trim();

/** Readable text of an HTML page: prefers <article>/<main>, drops chrome and markup. */
export function htmlToText(html) {
  let h = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|head|nav|footer|header|aside|form|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ');
  const main = /<article\b[\s\S]*<\/article>/i.exec(h) ?? /<main\b[\s\S]*<\/main>/i.exec(h);
  if (main && main[0].length > 800) h = main[0];
  h = h.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/blockquote)\b[^>]*>/gi, '\n');
  return decode(h.replace(TAG, ' '))
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** The passages of `text` that best match the query words, in page order, up to `budget` chars. */
export function excerpt(text, query, budget) {
  if (text.length <= budget) return text;
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
  const paras = text.split('\n').filter((p) => p.length > 40);
  const scored = paras.map((p, idx) => {
    const low = p.toLowerCase();
    return { p, idx, score: words.reduce((n, w) => n + (low.includes(w) ? 1 : 0), 0) + (/\d/.test(p) ? 0.3 : 0) };
  });
  const picked = [];
  let used = 0;
  for (const c of [...scored].sort((a, b) => b.score - a.score || a.idx - b.idx)) {
    if (budget - used < 80 && picked.length) break; // a few leftover chars are not a useful passage
    const p = c.p.slice(0, budget - used);
    picked.push({ idx: c.idx, p });
    used += p.length;
  }
  return picked.sort((a, b) => a.idx - b.idx).map((c) => c.p).join('\n');
}

// shortcut: checks the hostname only (no DNS-rebinding defence); upgrade if tools ever get write access.
export function assertPublicUrl(raw) {
  const u = new URL(raw);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http(s) URLs are allowed');
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const privateHost =
    h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.') && !h.includes(':') ||
    /^(127|10|0)\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h === '::1' || h === '::' || /^f[cde]/.test(h) && h.includes(':') || h.startsWith('::ffff:');
  if (privateHost) throw new Error('local and private addresses are not allowed');
  return u;
}

async function get(url, ms = 12000) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'ro-RO,ro;q=0.9,en;q=0.8', Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
    signal: AbortSignal.timeout(ms),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

/** Parses both DuckDuckGo result pages: html.duckduckgo.com (result__a) and lite.duckduckgo.com (result-link). */
export function parseDuckDuckGo(html) {
  const out = [];
  const link = String.raw`<a\b([^>]*class=['"]result(?:__a|-link)['"][^>]*)>`;
  for (const m of html.matchAll(new RegExp(`${link}([\\s\\S]*?)</a>([\\s\\S]*?)(?=${link}|$)`, 'g'))) {
    let url = decode(/href=["']([^"']+)["']/.exec(m[1])?.[1] ?? '');
    const redirect = /[?&]uddg=([^&]+)/.exec(url);
    if (redirect) url = decodeURIComponent(redirect[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    if (/duckduckgo\.com\/y\.js/.test(url)) continue; // ads
    const snip = /class=['"]result(?:__|-)snippet['"][^>]*>([\s\S]*?)<\/(?:a|td)>/.exec(m[3]);
    out.push({ title: stripTags(m[2]), url, snippet: snip ? stripTags(snip[1]) : '' });
  }
  return out;
}

export function parseBing(html) {
  const out = [];
  for (const m of html.matchAll(/<li class="b_algo"[\s\S]*?<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a><\/h2>([\s\S]*?)(?=<li class="b_algo"|$)/g)) {
    let url = decode(m[1]);
    const ck = /[?&]u=a1([A-Za-z0-9_-]+)/.exec(url); // Bing wraps targets as base64url
    if (ck) url = Buffer.from(ck[1], 'base64url').toString('utf8');
    const snip = /<p\b[^>]*>([\s\S]*?)<\/p>/.exec(m[3]);
    out.push({ title: stripTags(m[2]), url, snippet: snip ? stripTags(snip[1]) : '' });
  }
  return out;
}

/** @returns {Promise<{ title: string, url: string, snippet: string, content?: string }[]>} */
async function searchResults(query) {
  const q = encodeURIComponent(query);
  // DuckDuckGo's lite page answers plain requests most reliably; the others are fallbacks.
  const engines = [
    async () => parseDuckDuckGo(await (await get(`https://lite.duckduckgo.com/lite/?kp=1&q=${q}`)).text()),
    async () => parseDuckDuckGo(await (await get(`https://html.duckduckgo.com/html/?kp=1&q=${q}`)).text()),
    async () => parseBing(await (await get(`https://www.bing.com/search?adlt=strict&q=${q}`)).text()),
  ];
  let lastError = new Error('no results');
  for (const engine of engines) {
    try {
      const res = (await engine()).filter((r) => /^https?:\/\//.test(r.url));
      if (res.length) return res;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

async function readPage(url, query, budget) {
  const u = assertPublicUrl(url);
  const r = await get(u.href, 9000);
  const type = r.headers.get('content-type') ?? '';
  if (!/html|text|json|xml/.test(type)) throw new Error(`cannot read content of type ${type}`);
  const body = (await r.text()).slice(0, 1_500_000);
  const text = /html/.test(type) ? htmlToText(body) : body;
  return excerpt(text, query, budget);
}

// How deep a search goes per effort level: result count, pages opened, chars kept per page.
// Sized for an integrated GPU reading ~100 tokens per second; each opened page costs a few seconds.
const DEPTH = { low: [5, 1, 1200], medium: [5, 2, 1600], high: [6, 3, 2600] };

const searched = new Map(); // shortcut: never emptied, a session makes a few dozen searches at most

async function webSearch(query, effort) {
  const key = `${effort} ${query}`;
  const kept = searched.get(key);
  if (kept && Date.now() - kept.at < 3e5) return kept.results; // answering again within 5 minutes reuses the pages
  const [count, pages, budget] = DEPTH[effort] ?? DEPTH.medium;
  const results = (await searchResults(query)).slice(0, count).map((r) => ({ ...r, snippet: r.snippet.slice(0, 320) }));
  await Promise.all(
    results.slice(0, pages).map(async (r) => {
      try {
        r.content = await readPage(r.url, query, budget);
      } catch {
        // a page that fails to load still has its snippet
      }
    }),
  );
  searched.set(key, { at: Date.now(), results });
  return results;
}

// ---------- weather (Open-Meteo, no key) ----------

const WMO = { 0: 'senin', 1: 'mai mult senin', 2: 'parțial noros', 3: 'noros', 45: 'ceață', 48: 'ceață', 51: 'burniță', 53: 'burniță', 55: 'burniță', 61: 'ploaie slabă', 63: 'ploaie', 65: 'ploaie puternică', 66: 'ploaie înghețată', 67: 'ploaie înghețată', 71: 'ninsoare slabă', 73: 'ninsoare', 75: 'ninsoare puternică', 77: 'ninsoare', 80: 'averse', 81: 'averse', 82: 'averse puternice', 85: 'averse de ninsoare', 86: 'averse de ninsoare', 95: 'furtună', 96: 'furtună cu grindină', 99: 'furtună cu grindină' };

async function weather(place) {
  const geo = await (await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=ro&name=${encodeURIComponent(place)}`)).json();
  const loc = geo.results?.[0];
  if (!loc) throw new Error(`place not found: ${place}`);
  const w = await (
    await get(
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&timezone=auto&forecast_days=4` +
        '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code' +
        '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
    )
  ).json();
  return {
    place: [loc.name, loc.admin1, loc.country].filter(Boolean).join(', '),
    now: {
      temperature_c: w.current.temperature_2m,
      feels_like_c: w.current.apparent_temperature,
      humidity_percent: w.current.relative_humidity_2m,
      wind_kmh: w.current.wind_speed_10m,
      sky: WMO[w.current.weather_code] ?? 'necunoscut',
    },
    days: w.daily.time.map((date, k) => ({
      date,
      min_c: w.daily.temperature_2m_min[k],
      max_c: w.daily.temperature_2m_max[k],
      rain_chance_percent: w.daily.precipitation_probability_max[k],
      sky: WMO[w.daily.weather_code[k]] ?? 'necunoscut',
    })),
  };
}

function currentTime(timezone) {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('ro-RO', { dateStyle: 'full', timeStyle: 'long', timeZone: timezone || undefined });
  return { local: fmt.format(now), iso_utc: now.toISOString(), timezone: fmt.resolvedOptions().timeZone };
}

// ---------- registry ----------

export const fn = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });

/** Tool groups, as toggled in the composer menu. */
export const TOOLS = {
  web: [
    fn('web_search', 'Search the internet for current or factual information. Returns results with titles, URLs, snippets and extracted page content. Use it whenever the answer may have changed recently or you are not sure. Do not put a month or year in the query unless the user named one.', { query: { type: 'string', description: 'Search query, in the language most likely to find good results' } }, ['query']),
    fn('read_page', 'Open a web page and return its readable text. Use it for a URL the user gave you or to read a search result in depth.', { url: { type: 'string', description: 'Full http(s) URL' }, focus: { type: 'string', description: 'What you are looking for on the page' } }, ['url']),
  ],
  calculator: [
    fn('calculator', 'Evaluate a math expression exactly. Supports + - * / ^ %, parentheses, ! and functions sqrt, cbrt, abs, exp, ln, log, log2, sin, cos, tan (radians), round(x, digits), floor, ceil, min, max, mod, and constants pi, e. Always use it for arithmetic instead of computing in your head.', { expression: { type: 'string', description: 'For example: (1250 * 19%) + sqrt(2)' } }, ['expression']),
  ],
  time: [fn('current_time', 'Get the current date and time, optionally in a given IANA timezone.', { timezone: { type: 'string', description: 'For example Europe/Bucharest. Omit for the local timezone.' } }, [])],
  weather: [fn('weather', 'Current weather and a 4-day forecast for a city or place.', { place: { type: 'string', description: 'City name, for example București' } }, ['place'])],
};

/** @param {string[]} groups */
export const toolDefs = (groups) => groups.flatMap((g) => TOOLS[g] ?? []);

/**
 * Runs one tool call. Never throws: errors go back to the model as text so it can recover.
 * @param {string} name @param {Record<string, any>} args @param {{ effort?: string }} [opts]
 */
export async function runTool(name, args, opts = {}) {
  try {
    const a = args ?? {};
    switch (name) {
      case 'calculator':
        return { result: calculate(a.expression) };
      case 'web_search':
        // `today` sits next to the results because small models otherwise assume their training date
        return { today: new Date().toISOString().slice(0, 10), results: await webSearch(String(a.query ?? '').slice(0, 300), opts.effort ?? 'medium') };
      case 'read_page':
        return { url: a.url, text: await readPage(String(a.url), String(a.focus ?? ''), opts.effort === 'high' ? 6000 : 3500) };
      case 'current_time':
        return currentTime(a.timezone);
      case 'weather':
        return await weather(String(a.place ?? ''));
      default:
        return { error: `unknown tool ${name}` };
    }
  } catch (e) {
    return { error: String(e?.message ?? e) };
  }
}
