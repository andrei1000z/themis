// Tool use for models that cannot call tools themselves (Atlas 1): the app picks the tool by rules on the
// user's message, runs it, and hands the result to the model inside the user turn.

/** Lowercase, no diacritics, same length as the input (people type "cat e ceasul" as often as "cât e ceasul"). */
const plain = (s) => s.replace(/[^\x20-\x7e]/g, (c) => c.normalize('NFD').replace(/\p{M}/gu, '') || c).toLowerCase();

const SEARCH = /^\s*(te rog,?\s+)?(cauta|gaseste)(-mi)?(\s+pe\s+(net|internet|web|google))?\s*(despre\s+)?/;
const NEWS = /\b(stiri|stirile|ultimele|recent|recente|pretul|cine a castigat)\b|\bpe (net|internet|google)\b/;
const TIME = /\b(cat e ceasul|cat este ceasul|ce ora|cat e ora|ce zi|ce data|in ce (an|luna|zi)|ce an e)\b/;
const WEATHER = /\b(vremea|cate grade|ploua|ninge|meteo|temperatura)\b/;
// who/what/where questions: a 47M model makes the answer up, so it answers from search results instead
const FACT = /^\s*(cine (e|este|sunt|a fost|era)|ce (e|este|inseamna|a fost) |unde (e|este|se afla)|cand (a|s-a|e|este))\b/;
const REMEMBER = /^\s*(?:te rog,?\s+)?(?:tine minte|retine|memoreaza|remember)(?:\s+(?:ca|that))?\s+(.{3,})/;
const NOT_A_PLACE = new Set(['azi', 'astazi', 'maine', 'acum', 'weekend', 'seara', 'dimineata', 'noapte', 'saptamana', 'momentul', 'moment', 'zilele', 'urmatoarele', 'afara']);

// "am 300 de lei și primesc 450": the verb gives the operation; a 47M model adds unreliably, the calculator never
const MORE = /^(primesc|primit|primeste|castig|castigat|gasesc|gasit|incasez|incasat|adun|adaug|mai primesc|vin|cumpar inca)/;
const LESS = /^(cheltui|cheltuiesc|cheltuit|dau|dat|pierd|pierdut|platesc|platit|imprumut|scad|consum|mananc|mancat|vand|vandut|raman fara)/;
function wordProblem(t) {
  const m = t.match(/\b(\d+(?:\.\d+)?)\b[^\d?]*?\b((?:mai )?[a-z]+(?: inca)?)\s+(?:(?:inca|alti|alte|inapoi)\s+)?(\d+(?:\.\d+)?)\b/);
  if (!m || !/\b(am|are|aveam|avea|ai|avem|au)\b/.test(t.slice(0, m.index + m[1].length + 12))) return '';
  if (MORE.test(m[2])) return `${m[1]} + ${m[3]}`;
  if (LESS.test(m[2])) return `${m[1]} - ${m[3]}`;
  return '';
}

/** The arithmetic expression inside a message, in the calculator's syntax, or '' when there is none. */
function arithmetic(t) {
  const s = t
    .replace(/(\d)\s*(?:x|×|ori|inmultit cu)\s*(?=\d)/g, '$1*')
    .replace(/(\d)\s*(?::|÷|impartit la)\s*(?=\d)/g, '$1/')
    .replace(/(\d)\s*plus\s*(?=\d)/g, '$1+')
    .replace(/(\d)\s*minus\s*(?=\d)/g, '$1-')
    .replace(/(\d),(?=\d)/g, '$1.');
  const m = s.match(/[\d(][\d\s.()]*(?:[+\-*/^][\s(]*\d[\d\s.()]*)+/);
  if (!m) return '';
  // "24/7" or "2024-2025" inside ordinary talk is not a sum: the message must ask for one, or be mostly the expression
  const asks = /\b(cat|calcul|rezultat|socot)/.test(s) || s.includes('=');
  return asks || m[0].replace(/\s/g, '').length >= s.replace(/\s/g, '').length * 0.6 ? m[0].trim() : '';
}

/**
 * @param {string} text the user's message
 * @param {Record<string, boolean>} on tool groups switched on in the menu (web, calculator, time, weather)
 * @param {string} [previous] the user's message before this one: a bare "caută pe net" searches for it
 * @returns {{ tool: string, args: Record<string, string> } | null}
 */
export function route(text, on, previous = '') {
  const t = plain(text);
  const keep = on.memory && t.match(REMEMBER);
  if (keep) return { tool: 'remember', args: { fact: text.trim().slice(keep[0].length - keep[1].length).trim() } };
  const asked = t.match(SEARCH); // an explicit "caută ..." wins over every other rule
  if (on.web && asked) return { tool: 'web_search', args: { query: text.slice(asked[0].length).replace(/^[\s.!?]+/, '').trim() || previous.trim() || text.trim() } };
  const expression = on.calculator ? arithmetic(t) || wordProblem(t) : '';
  if (expression) return { tool: 'calculator', args: { expression } };
  if (on.time && TIME.test(t)) return { tool: 'current_time', args: {} };
  if (on.weather && WEATHER.test(t)) {
    const words = (t.match(/\b(?:in|la|din|pentru)\s+([a-z-]+(?:\s+[a-z-]+)?)/)?.[1] ?? '').split(/\s+/);
    const place = words.slice(0, words.findIndex((w) => NOT_A_PLACE.has(w)) >>> 0).join(' ');
    return { tool: 'weather', args: { place: place || 'București' } }; // shortcut: fixed default city, make it a setting if asked
  }
  if (on.web && (NEWS.test(t) || FACT.test(t))) return { tool: 'web_search', args: { query: text.trim() } };
  return null;
}

const PAGE = /\b(prezentar[ei]|slide|slideuri|slide-uri|pagina web|site|website|afis|poster|design|grafic interactiv|diagrama|joc|presentation|slides|web page|chart|game)\b/;
/** True when the message asks for a page, slides, a design or a game: work for a model that writes HTML, not Atlas. */
export const wantsPage = (text) => PAGE.test(plain(text));

/** A tool result as the short plain text shown to the user and given to the model. */
export function contextText(tool, args, r) {
  if (tool === 'calculator') return `${args.expression} = ${r.result}`;
  if (tool === 'remember') return `Am reținut: ${args.fact}`;
  if (tool === 'current_time') return `Acum este ${r.local}.`;
  if (tool === 'weather') {
    const days = r.days.map((d) => `${d.date}: ${d.min_c}…${d.max_c} °C, ${d.sky}, șanse de ploaie ${d.rain_chance_percent}%`);
    return [`Vremea în ${r.place}: ${r.now.temperature_c} °C (se simt ca ${r.now.feels_like_c} °C), ${r.now.sky}, vânt ${r.now.wind_kmh} km/h, umiditate ${r.now.humidity_percent}%.`, ...days].join('\n');
  }
  return r.results
    .map((x, i) => `${i + 1}. ${x.title}: ${String(x.snippet || x.content || '').replace(/\s+/g, ' ').slice(0, 320)}`)
    .join('\n')
    .slice(0, 1200);
}

/** The user turn Atlas is trained on when a tool ran. Keep byte-exact: the training data uses this format. */
export const withContext = (context, question) => `Context:\n${context}\n\nÎntrebare: ${question}`;
