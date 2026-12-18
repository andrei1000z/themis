// Curated Ollama models (sizes in GB as published in the registry, checked 2026-12-17), smallest first.
// What an installed model can really do comes from Ollama at runtime; `caps` here only labels the cards.
export const CATALOG = [
  { id: 'openbmb/minicpm5', name: 'MiniCPM 5', size: 0.7, caps: [], blurb: 'Minuscul și fulger, făcut pentru laptopuri și telefoane. Fără unelte.' },
  { id: 'qwen3:1.7b', name: 'Qwen 3 · 1.7B', size: 1.4, caps: ['tools', 'thinking'], blurb: 'Mic și foarte rapid, pentru întrebări simple.' },
  { id: 'openbmb/minicpm5-2b', name: 'MiniCPM 5 · 2B', size: 1.6, caps: ['thinking'], blurb: 'Mic, dar isteț; gândește înainte să răspundă. Fără unelte.' },
  { id: 'granite4:3b', name: 'Granite 4 · 3B', size: 2.1, caps: ['tools'], blurb: 'Ușor și ascultător cu uneltele.' },
  { id: 'ministral-3:3b', name: 'Ministral 3 · 3B', size: 3.0, caps: ['tools', 'vision'], blurb: 'Rapid, vede imagini.' },
  { id: 'qwen3.5:4b', name: 'Qwen 3.5 · 4B', size: 3.3, caps: ['tools', 'thinking', 'vision'], blurb: 'Echilibrat: gândește, folosește unelte, vede imagini.' },
  { id: 'ministral-3:8b', name: 'Ministral 3 · 8B', size: 6.0, caps: ['tools', 'vision'], blurb: 'Răspunsuri mai bune, viteză medie.' },
  { id: 'qwen3.5:9b', name: 'Qwen 3.5 · 9B', size: 6.6, caps: ['tools', 'thinking', 'vision'], blurb: 'Raționament solid pentru sarcini grele.' },
  { id: 'gemma4:12b', name: 'Gemma 4 · 12B', size: 8.0, caps: ['tools', 'thinking', 'vision'], blurb: 'Scrie bine în română, cere memorie multă.' },
  { id: 'hf.co/openbmb/MiniCPM5-15B-A2.5B-GGUF:Q4_K_M', name: 'MiniCPM 5 · 15B', size: 9.1, caps: ['tools', 'thinking'], blurb: 'Model mare care activează doar 2,5B parametri pe răspuns. Cere Ollama recent.' },
  { id: 'ministral-3:14b', name: 'Ministral 3 · 14B', size: 9.1, caps: ['tools', 'vision'], blurb: 'Cel mai mare Ministral, pentru plăci video bune.' },
  { id: 'gpt-oss:20b', name: 'GPT-OSS · 20B', size: 13.8, caps: ['tools', 'thinking'], blurb: 'Raționament puternic, are nevoie de 16 GB VRAM.' },
  { id: 'qwen3:30b', name: 'Qwen 3 · 30B', size: 18.6, caps: ['tools', 'thinking'], blurb: 'Pentru stații cu 24 GB VRAM.' },
];

// Our own models. They run in Themis's own engine (atlas.js), not in Ollama.
export const OURS = [{ id: 'atlas-1', name: 'Atlas 1', size: 0.09, blurb: 'Primul nostru model, antrenat de la zero în română. 47M parametri: mic și rapid, bun de conversație scurtă. Uneltele le alege aplicația pentru el.' }];

/**
 * Picks up to three models for this machine. A model that fits in VRAM runs fast; on CPU only
 * small models stay usable, so the "fast" budget is a quarter of RAM and the ceiling is 40%.
 * @param {{ ramGB: number, vramGB: number }} hw
 * @returns {{ id: string, role: 'best' | 'fast' | 'smart' }[]}
 */
export function recommend(hw) {
  const onGpu = hw.vramGB >= 4;
  const fastBudget = onGpu ? hw.vramGB * 0.85 : hw.ramGB * 0.25;
  const maxBudget = onGpu ? hw.vramGB * 0.85 + hw.ramGB * 0.25 : hw.ramGB * 0.4;
  // Only models that can use tools are recommended: search and the calculator depend on it.
  const able = CATALOG.filter((m) => m.caps.includes('tools'));
  const largest = (budget) => able.filter((m) => m.size <= budget).at(-1);
  const best = largest(fastBudget) ?? able[0];
  const fast = largest(best.size / 2);
  const smart = largest(maxBudget);
  /** @type {{ id: string, role: 'best' | 'fast' | 'smart' }[]} */
  const picks = [{ id: best.id, role: 'best' }];
  if (fast && fast.id !== best.id) picks.push({ id: fast.id, role: 'fast' });
  if (smart && smart.id !== best.id) picks.push({ id: smart.id, role: 'smart' });
  return picks;
}
