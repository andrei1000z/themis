// Keeps a long conversation inside the model's context window.

const size = (m) => (m.content?.length ?? 0) + (m.thinking?.length ?? 0) + (m.images?.length ? 3000 : 0);

/**
 * Drops the oldest turns, whole, until the history fits. The current turn (from the last user message on) always stays.
 * shortcut: counts characters (about 3.5 per token), use the tokenizer if answers start losing the thread.
 * @param {any[]} history @param {number} budget characters
 */
export function fitContext(history, budget) {
  const lastUser = history.findLastIndex((m) => m.role === 'user');
  let total = history.reduce((n, m) => n + size(m), 0);
  let cut = 0;
  while (total > budget && cut < lastUser) {
    do total -= size(history[cut++]);
    while (cut < lastUser && history[cut].role !== 'user'); // never start on an answer or a tool result
  }
  return history.slice(cut);
}
