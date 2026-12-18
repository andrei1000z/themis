import { t } from './i18n.js';
// Minimal Markdown to HTML. Everything is HTML-escaped first, so model output can never inject markup.

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, '$1<a href="$2" target="_blank" rel="noreferrer">$2</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u0000(\d+)\u0000/g, (_, k) => `<code>${codes[k]}</code>`).replace(/\n/g, '<br>');
}

// Colours for code that is already HTML-escaped: comments, strings, keywords, numbers.
// shortcut: one token pattern for every language, swap in a real highlighter if the colours start to mislead
const TOKEN =
  /((?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?<![\w&])#(?=[ !])[^\n]*)|(&quot;(?:\\.|(?!&quot;)[^\n\\])*&quot;|&#39;(?:\\.|(?!&#39;)[^\n\\])*&#39;|`[^`\n]*`)|\b(as|async|await|break|case|catch|class|const|continue|def|default|do|elif|else|except|export|extends|false|False|finally|fn|for|from|func|function|if|impl|import|in|interface|lambda|let|match|new|None|not|null|pass|pub|raise|return|static|struct|switch|this|throw|true|True|try|typeof|undefined|use|var|void|while|with|yield)\b|(?<![\w#.])(\d+(?:\.\d+)?)\b/g;
const PLAIN = /^(|text|txt|plaintext|markdown|md|output|console)$/i;
const highlight = (code, language) =>
  PLAIN.test(language) ? code : code.replace(TOKEN, (all, c, s, k) => `<span class="${c ? 'tc' : s ? 'ts' : k ? 'tk' : 'tn'}">${all}</span>`);

const LIST =/^\s*([-*+]|\d+[.)])\s+(.*)/;
const FENCE = /^\s*```/;
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
const isTableAt = (lines, i) => /^\s*\|.*\|\s*$/.test(lines[i]) && /^\s*\|?\s*:?-{2,}[\s:|-]*$/.test(lines[i + 1] ?? '');
const startsBlock = (lines, i) => FENCE.test(lines[i]) || /^#{1,6}\s/.test(lines[i]) || LIST.test(lines[i]) || /^\s*&gt;/.test(lines[i]) || isTableAt(lines, i);

/** @param {string} src */
export function renderMarkdown(src) {
  const lines = escapeHtml(src).split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    let m;
    if (FENCE.test(l)) {
      const buf = [];
      const language = /```\s*([\w+-]*)/.exec(l)?.[1] ?? '';
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) buf.push(lines[i]);
      i++;
      const live = /^(html|svg)$/i.test(language); // a page or drawing the app can show next to the chat
      out.push(`<pre${live ? ` data-lang="${language.toLowerCase()}"` : ''}>${language ? `<span class="lang">${language}</span>` : ''}<button class="copy ms" type="button" title="${t('Copy code')}">content_copy</button><code>${highlight(buf.join('\n'), language)}</code>${live ? `<button class="preview" type="button"><span class="ms">play_circle</span>${t('Open preview')}</button>` : ''}</pre>`);
    } else if ((m = /^(#{1,6})\s+(.*)/.exec(l))) {
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) {
      out.push('<hr>');
      i++;
    } else if (/^\s*&gt;/.test(l)) {
      const buf = [];
      for (; i < lines.length && /^\s*&gt;/.test(lines[i]); i++) buf.push(lines[i].replace(/^\s*&gt;\s?/, ''));
      out.push(`<blockquote>${inline(buf.join('\n'))}</blockquote>`);
    } else if (isTableAt(lines, i)) {
      const head = cells(l);
      const rows = [];
      for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(cells(lines[i]));
      out.push(`<div class="table"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if ((m = LIST.exec(l))) {
      const tag = /\d/.test(m[1]) ? 'ol' : 'ul';
      const items = [];
      for (; i < lines.length; i++) {
        const item = LIST.exec(lines[i]);
        if (item && /\d/.test(item[1]) !== (tag === 'ol')) break; // a different kind of list starts
        if (item) items.push(item[2]);
        else if (/^\s+\S/.test(lines[i]) && items.length) items[items.length - 1] += `\n${lines[i].trim()}`; // continuation line
        else if (!lines[i].trim() && /\d/.test(LIST.exec(lines[i + 1] ?? '')?.[1] ?? '?') === (tag === 'ol') && LIST.test(lines[i + 1] ?? '')) continue; // blank line between items
        else break;
      }
      out.push(`<${tag}>${items.map((it) => `<li>${inline(it)}</li>`).join('')}</${tag}>`);
    } else if (!l.trim()) {
      i++;
    } else {
      const buf = [l];
      for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i++) buf.push(lines[i]);
      out.push(`<p>${inline(buf.join('\n'))}</p>`);
    }
  }
  return out.join('');
}

/** The ```html and ```svg blocks of an answer, as written (not escaped). @param {string} md */
export const liveBlocks = (md) => [...md.matchAll(/```(html|svg)[^\n]*\n([\s\S]*?)```/gi)].map((m) => ({ lang: m[1].toLowerCase(), code: m[2] }));

/** Plain text for speech: no code blocks, markup or links. */
export const toSpeech = (md) =>
  md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#`>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
