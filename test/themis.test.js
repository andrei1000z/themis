import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { assertPublicUrl, calculate, excerpt, htmlToText, parseBing, parseDuckDuckGo, runTool, toolDefs } from '../tools.js';
import { CATALOG, recommend } from '../renderer/catalog.js';
import { renderMarkdown, toSpeech } from '../renderer/md.js';

test('calculator: precedence, functions, percent, errors', async () => {
  assert.equal(calculate('2 + 3 * 4'), 14);
  assert.equal(calculate('-2^2'), -4);
  assert.equal(calculate('2^3^2'), 512);
  assert.equal(calculate('0.1 + 0.2'), 0.3);
  assert.equal(calculate('18% * 2450'), 441);
  assert.equal(calculate('sqrt(16) + max(1, 2, 3) + 5!'), 127);
  assert.equal(calculate('17 × 23'), 391);
  assert.equal(calculate('round(pi, 2)'), 3.14);
  assert.equal(calculate('1e3 / 4'), 250);
  assert.throws(() => calculate('2 +'));
  assert.throws(() => calculate('1 / 0'));
  assert.throws(() => calculate('constructor("x")'));
  assert.throws(() => calculate('process.exit()'));
  assert.deepEqual(await runTool('calculator', { expression: '(1250 * 19%) + 1' }), { result: 238.5 });
  assert.ok((await runTool('calculator', { expression: 'nope' })).error);
});

test('web: html to text, excerpt, result parsers', () => {
  const html = '<html><head><title>x</title><style>p{}</style></head><body><nav>menu</nav><article><h1>Titlu &amp; rest</h1><p>Primul paragraf.</p><script>evil()</script><p>Al doilea&nbsp;paragraf &#537;i gata.</p>' + '<p>umplutură text lung</p>'.repeat(60) + '</article></body></html>';
  const text = htmlToText(html);
  assert.match(text, /^Titlu & rest\nPrimul paragraf\.\nAl doilea paragraf și gata\./);
  assert.doesNotMatch(text, /evil|menu/);

  const long = ['Despre pisici și alte animale de companie din casă.', 'Prețul benzinei a ajuns la 7,5 lei pe litru în decembrie.', 'Un paragraf oarecare despre nimic în mod special, foarte lung.'].join('\n');
  assert.equal(excerpt(long, 'prețul benzinei', 60), 'Prețul benzinei a ajuns la 7,5 lei pe litru în decembrie.');

  const ddg = '<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1&amp;rut=x">Un <b>titlu</b></a><a class="result__snippet" href="#">Un <b>fragment</b> aici</a>';
  assert.deepEqual(parseDuckDuckGo(ddg), [{ title: 'Un titlu', url: 'https://example.com/a?b=1', snippet: 'Un fragment aici' }]);

  const lite = `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Flite&amp;rut=x" class='result-link'>Titlu lite</a></td><td class='result-snippet'>\n Fragment <b>lite</b>\n</td>`;
  assert.deepEqual(parseDuckDuckGo(lite + lite), Array(2).fill({ title: 'Titlu lite', url: 'https://example.com/lite', snippet: 'Fragment lite' }));

  const target = Buffer.from('https://example.org/pagina').toString('base64url');
  const bing = `<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;u=a1${target}&amp;ntb=1">Titlu Bing</a></h2><p class="b_lineclamp2">Fragment Bing</p></li>`;
  assert.deepEqual(parseBing(bing), [{ title: 'Titlu Bing', url: 'https://example.org/pagina', snippet: 'Fragment Bing' }]);
});

test('web: private and non-http addresses are refused', async () => {
  for (const bad of ['http://localhost:11434/api/tags', 'http://127.0.0.1/', 'http://192.168.1.1/', 'http://10.0.0.5/x', 'http://[::1]/', 'file:///C:/Windows/win.ini', 'http://router/', 'http://169.254.169.254/latest']) {
    assert.throws(() => assertPublicUrl(bad), bad);
  }
  assert.equal(assertPublicUrl('https://ro.wikipedia.org/wiki/Themis').hostname, 'ro.wikipedia.org');
  assert.match((await runTool('read_page', { url: 'http://127.0.0.1:11434/' })).error, /not allowed/);
});

test('tools: definitions follow the enabled groups', () => {
  assert.deepEqual(toolDefs(['calculator', 'time']).map((t) => t.function.name), ['calculator', 'current_time']);
  assert.deepEqual(toolDefs(['web', 'bogus']).map((t) => t.function.name), ['web_search', 'read_page']);
});

test('recommend: matches the hardware', () => {
  const ids = (hw) => Object.fromEntries(recommend(hw).map((p) => [p.role, p.id]));
  assert.deepEqual(ids({ ramGB: 15.7, vramGB: 0 }), { best: 'qwen3.5:4b', fast: 'qwen3:1.7b', smart: 'ministral-3:8b' });
  assert.deepEqual(ids({ ramGB: 8, vramGB: 0 }), { best: 'qwen3:1.7b', smart: 'ministral-3:3b' });
  assert.equal(ids({ ramGB: 32, vramGB: 24 }).best, 'qwen3:30b');
  assert.equal(ids({ ramGB: 32, vramGB: 12 }).best, 'ministral-3:14b');
  assert.equal(ids({ ramGB: 2, vramGB: 0 }).best, 'qwen3:1.7b');
  assert.ok(CATALOG.some((m) => m.id === 'openbmb/minicpm5-2b'));
  for (const hw of [{ ramGB: 4, vramGB: 0 }, { ramGB: 64, vramGB: 48 }]) assert.ok(recommend(hw).every((p) => CATALOG.some((m) => m.id === p.id)));
});

test('markdown: renders the basics and never lets HTML through', () => {
  assert.equal(renderMarkdown('Salut **lume** și `cod`'), '<p>Salut <strong>lume</strong> și <code>cod</code></p>');
  assert.equal(renderMarkdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.doesNotMatch(renderMarkdown('[x](javascript:alert(1))'), /<a /);
  assert.equal(renderMarkdown('[sursă](https://a.ro/x?y=1&z=2)'), '<p><a href="https://a.ro/x?y=1&amp;z=2" target="_blank" rel="noreferrer">sursă</a></p>');
  assert.equal(renderMarkdown('- a\n- b\n\n1. c'), '<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>');
  assert.equal(renderMarkdown('```js\nlet a = 1 < 2;\n```'), '<pre><span class="lang">js</span><button class="copy ms" type="button" title="Copy code">content_copy</button><code><span class="tk">let</span> a = <span class="tn">1</span> &lt; <span class="tn">2</span>;</code></pre>');
  assert.equal(renderMarkdown("```py\nx = 'it' # note\n```").match(/<code>(.*)<\/code>/)[1], 'x = <span class="ts">&#39;it&#39;</span> <span class="tc"># note</span>');
  assert.equal(renderMarkdown('```\nfor you\n```'), '<pre><button class="copy ms" type="button" title="Copy code">content_copy</button><code>for you</code></pre>');
  assert.equal(renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |'), '<div class="table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>');
  assert.equal(renderMarkdown('linia 1\nvezi https://a.ro.'), '<p>linia 1<br>vezi <a href="https://a.ro" target="_blank" rel="noreferrer">https://a.ro</a>.</p>');
  assert.equal(toSpeech('## Titlu\n**Salut** [aici](https://a.ro) `x`\n```\ncod\n```'), 'Titlu Salut aici x');
});

test('Atlas never repeats a 3-token sequence', async () => {
  const { repeats } = await import('../atlas.js');
  assert.deepEqual(repeats([5, 6, 7, 9, 5, 6], 3), [7]);
  assert.deepEqual(repeats([5, 6, 7], 3), []);
  assert.deepEqual(repeats([5, 6, 7, 5, 6], 0), []);
});

test('Atlas 1 engine matches PyTorch', { skip: !existsSync('vendor/atlas/atlas1.bin') && 'weights not exported' }, async () => {
  const { chatIds, generate, loadModel, makeTokenizer, normalize } = await import('../atlas.js');
  const ref = JSON.parse(readFileSync('test/atlas-ref.json', 'utf8'));
  const tok = makeTokenizer(JSON.parse(readFileSync('vendor/atlas/tokenizer.json', 'utf8')));
  ref.texts.forEach((t, i) => assert.deepEqual(tok.encode(normalize(t)), ref.ids[i], t));
  assert.deepEqual(chatIds(tok, [{ role: 'system', content: 'ignored' }, { role: 'user', content: 'Care este capitala României?' }]), ref.prompt_ids);
  const model = loadModel('vendor/atlas');
  const out = [...generate(model, ref.prompt_ids, { maxNew: 16, temperature: 0, repPenalty: 1, noRepeat: 0 })].filter((id) => id >= 0);
  assert.deepEqual(out, ref.greedy);
  // same prompt again: everything comes from the key/value cache and must give the same answer
  assert.deepEqual([...generate(model, ref.prompt_ids, { maxNew: 16, temperature: 0, repPenalty: 1, noRepeat: 0 })].filter((id) => id >= 0), ref.greedy);
  assert.equal(new TextDecoder().decode(Buffer.concat(out.map((id) => tok.bytes(id)))).trim(), ref.greedy_text.trim());
});

test('route: which message goes to which tool', async () => {
  const { contextText, route, withContext } = await import('../renderer/route.js');
  const on = { web: true, calculator: true, time: true, weather: true };
  const tool = (text, groups = on) => route(text, groups)?.tool ?? null;
  assert.deepEqual(route('cat e 37 * 12', on), { tool: 'calculator', args: { expression: '37 * 12' } });
  assert.equal(calculate(route('Cât face 12,5 ori 4 plus 2?', on).args.expression), 52);
  assert.equal(calculate(route('100 împărțit la 8', on).args.expression), 12.5);
  assert.equal(tool('cat e ceasul'), 'current_time');
  assert.equal(tool('În ce an suntem?'), 'current_time');
  assert.deepEqual(route('cum e vremea in cluj azi', on).args, { place: 'cluj' });
  assert.deepEqual(route('ploua maine?', on), { tool: 'weather', args: { place: 'București' } });
  assert.deepEqual(route('Am 300 de lei si primesc 450. Cati lei am?', on).args, { expression: '300 + 450' });
  assert.deepEqual(route('Ana are 200 de lei și cheltuie 75 pe o carte. Câți lei îi rămân?', on).args, { expression: '200 - 75' });
  assert.deepEqual(route('Am 50 de lei, mai primesc 30 de la bunica. Câți am acum?', on).args, { expression: '50 + 30' });
  assert.equal(tool('Am 2 frați și 3 surori'), null);
  assert.deepEqual(route('cauta pe net', on, 'cine e Nicușor Dan?').args, { query: 'cine e Nicușor Dan?' });
  assert.deepEqual(route('cine e Nicușor Dan?', on).args, { query: 'cine e Nicușor Dan?' });
  assert.equal(tool('ce e un vulcan?'), 'web_search');
  assert.equal(tool('de ce e cerul albastru?'), null);
  assert.equal(tool('ce mai faci?'), null);
  assert.equal(tool('cine esti?'), null);
  assert.deepEqual(route('cauta pe net ultimele stiri despre Simona Halep', on), { tool: 'web_search', args: { query: 'ultimele stiri despre Simona Halep' } });
  assert.equal(tool('cine a câștigat meciul de aseară'), 'web_search');
  for (const chat of ['salut', 'Salut, ce faci?', 'spune-mi o poveste', 'sunt disponibil 24/7 pentru tine', 'am fost la mare in 2024-2025', 'de doua ori pe zi']) assert.equal(tool(chat), null, chat);
  assert.equal(tool('tine minte ca imi place cafeaua', { ...on, memory: true }), 'remember');
  assert.deepEqual(route('Ține minte că mă cheamă Andrei', { memory: true }).args, { fact: 'mă cheamă Andrei' });
  assert.equal(tool('tine minte ca imi place cafeaua'), null); // memory off
  const { wantsPage } = await import('../renderer/route.js');
  assert.ok(wantsPage('Fă o prezentare (slide-uri) despre fotosinteza') && wantsPage('build a web page for my cafe'));
  assert.ok(!wantsPage('salut, ce faci?') && !wantsPage('cat e 37 * 12'));
  assert.equal(tool('cat e 37 * 12', { ...on, calculator: false }), null); // a tool switched off never runs
  assert.equal(tool('cauta pe net stiri', { ...on, web: false }), null);
  assert.equal(withContext('37 * 12 = 444', 'cat e 37 * 12'), 'Context:\n37 * 12 = 444\n\nÎntrebare: cat e 37 * 12');
  assert.equal(contextText('calculator', { expression: '37 * 12' }, { result: 444 }), '37 * 12 = 444');
  assert.ok(contextText('web_search', {}, { results: Array.from({ length: 9 }, () => ({ title: 'T', snippet: 'x'.repeat(400) })) }).length <= 1200);
});

test('i18n: every interface text has a Romanian translation', async () => {
  const { RO, t } = await import('../renderer/i18n.js');
  const keys = [...readFileSync('renderer/app.js', 'utf8').matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
  assert.ok(keys.length > 80);
  for (const key of [...keys, ...CATALOG.map((m) => m.blurb)]) assert.ok(RO[key], `no Romanian text for: ${key}`);
  assert.equal(t('Install version {0}', '1.2.0'), 'Install version 1.2.0'); // English is the default
});

test('fitContext: drops the oldest turns whole and keeps the current one', async () => {
  const { fitContext } = await import('../renderer/context.js');
  const turn = (n) => [{ role: 'user', content: `q${n}`.padEnd(100) }, { role: 'assistant', content: `a${n}`.padEnd(100) }];
  const history = [...turn(1), ...turn(2), { role: 'user', content: 'q3'.padEnd(500) }, { role: 'tool', content: 'r'.padEnd(500) }];
  assert.equal(fitContext(history, 5000).length, 6);
  assert.deepEqual(fitContext(history, 1250).map((m) => m.content.trim()), ['q2', 'a2', 'q3', 'r']);
  assert.deepEqual(fitContext(history, 10).map((m) => m.content.trim()), ['q3', 'r']); // the current turn stays even when it is too long
});

test('mcp: starts a stdio server, lists its tools and calls one', async () => {
  const { McpServer, slug } = await import('../mcp.js');
  const server = await new McpServer('Fake Math', `"${process.execPath}" scripts/fake-mcp.js`).start(15000);
  try {
    assert.deepEqual(server.tools.map((t) => t.name), ['add']);
    assert.deepEqual(await server.call('add', { a: 2, b: 40 }), { text: '42' });
    assert.deepEqual(await server.call('add', { a: 'x', b: 1 }), { error: 'a must be a number' });
    assert.equal(slug('Fake Math!'), 'fake_math');
  } finally {
    server.stop();
  }
  assert.match((await server.call('add', { a: 1, b: 1 })).error, /not running/);
});

test('tasks: a task runs once per slot, never early, weekdays skip weekends', async () => {
  const { dueSlot } = await import('../renderer/tasks.js');
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m); // December 2026: the 18th is a Friday
  const task = { time: '08:00', repeat: 'daily', last: at(17, 12).getTime() };
  assert.equal(dueSlot(task, at(18, 7, 59)), 0);
  assert.equal(dueSlot(task, at(18, 8, 1)), at(18, 8).getTime());
  assert.equal(dueSlot({ ...task, last: at(18, 8, 1).getTime() }, at(18, 20)), 0); // already ran today
  assert.equal(dueSlot({ ...task, last: at(18, 9).getTime() }, at(18, 10)), 0); // created after today's slot: first run tomorrow
  assert.equal(dueSlot({ ...task, repeat: 'weekdays' }, at(19, 9)), 0); // Saturday
  assert.equal(dueSlot({ ...task, repeat: 'weekdays' }, at(21, 9)), at(21, 8).getTime()); // Monday
});

test('md: html and svg blocks get a preview button and come back raw', async () => {
  const { liveBlocks } = await import('../renderer/md.js');
  const md = 'Gata:\n```html\n<h1>a & b</h1>\n```\nși\n```svg\n<svg/>\n```';
  assert.match(renderMarkdown(md), /<pre data-lang="html">.*<button class="preview"/);
  assert.deepEqual(liveBlocks(md), [{ lang: 'html', code: '<h1>a & b</h1>\n' }, { lang: 'svg', code: '<svg/>\n' }]);
});
