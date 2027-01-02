'use strict';

const BASE_URL = 'https://www.luogu.com.cn';
const CDN_BASE = 'https://cdn.luogu.com.cn';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveLuoguImageUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) {
    return '';
  }
  if (url.startsWith('//')) {
    return `https:${url}`;
  }
  if (url.startsWith('/')) {
    return `${BASE_URL}${url}`;
  }
  if (url.startsWith('upload/')) {
    return `${CDN_BASE}/${url}`;
  }
  if (/^https?:\/\//i.test(url)) {
    return url;
  }
  return '';
}

function renderInlineMarkdown(text) {
  let out = escapeHtml(text);
  const tokens = [];
  const stash = (value) => {
    const key = `\x00LG_TOK_${tokens.length}\x00`;
    tokens.push(value);
    return key;
  };
  // Protect inline code
  out = out.replace(/`([^`]+)`/g, (_, code) => stash(`<code>${code}</code>`));
  // Protect math spans
  out = out.replace(
    /\$\$(?:(?!\$\$).)+\$\$|\$(?!\$)(?:\\.|[^$\\])+\$|\\\((?:(?!\\\)).)+\\\)|\\\[(?:(?!\\\]).)+\\\]/g,
    (match) => stash(match)
  );
  // Markdown backslash escapes
  out = out.replace(/\\(&lt;|&gt;|&quot;|&#39;)/g, (_, ent) => stash(ent));
  out = out.replace(/\\([\\`*_{}[\]()#+\-.!~|])/g, (_, ch) => stash(ch));
  // Inline <br>
  out = out.replace(/&lt;br\s*\/?&gt;/gi, '<br>');
  // Images
  out = out.replace(
    /!\[([^\]]*)\]\(([^\s)]+)(?:\s+(?:&quot;[^&]*&quot;|&#39;[^&]*&#39;))?\)/g,
    (full, alt, rawUrl) => {
      const resolved = resolveLuoguImageUrl(rawUrl);
      return resolved
        ? stash(`<img src="${resolved}" alt="${alt}" referrerpolicy="no-referrer" style="max-width:100%;">`)
        : full;
    }
  );
  // Links (absolute http/https and Luogu relative paths)
  out = out.replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g, (_m, label, url) => {
    const probMatch = url.match(/^\/problem\/([A-Za-z0-9_]+)(?:[?#].*)?$/i);
    if (probMatch && !/^(list|solution|mine)$/i.test(probMatch[1])) {
      return stash(`<a href="#" data-open-pid="${escapeHtml(probMatch[1])}">${label}</a>`);
    }
    const resolved = url.startsWith('/') ? `${BASE_URL}${url}` : url;
    return stash(`<a href="${resolved}">${label}</a>`);
  });
  // Strikethrough
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // Bold & italic
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(?<!\w)\*(?!\s)([^*\s](?:[^*]*[^*\s])?)\*(?!\w)/g, '<em>$1</em>');
  // Restore stashed tokens
  out = out.replace(/\x00LG_TOK_(\d+)\x00/g, (_, idx) => tokens[Number(idx)]);
  return out;
}

const CODE_LANGS = new Set(['c', 'cpp', 'c++', 'cc', 'cxx', 'h', 'hpp', 'java', 'python', 'py', 'js', 'ts']);

function shouldHighlightCode(code, lang) {
  const normalizedLang = String(lang || '').trim().toLowerCase();
  if (normalizedLang && CODE_LANGS.has(normalizedLang)) {
    return true;
  }
  return false;
}

function highlightCode(rawCode, lang = '') {
  const code = String(rawCode || '');
  if (!shouldHighlightCode(code, lang)) {
    return escapeHtml(code);
  }
  const isPy = /^(?:py|python)$/i.test(String(lang || '').trim());
  const ctrlKeywords = new Set([
    'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default',
    'break', 'continue', 'goto', 'try', 'catch', 'throw', 'using', 'namespace',
    'import', 'from', 'def', 'elif', 'pass', 'with', 'as', 'yield'
  ]);
  const typeKeywords = new Set([
    'int', 'void', 'char', 'short', 'long', 'float', 'double', 'bool',
    'signed', 'unsigned', 'const', 'static', 'extern', 'struct', 'union',
    'enum', 'typedef', 'sizeof', 'auto', 'class', 'public', 'private',
    'protected', 'virtual', 'template', 'typename', 'true', 'false',
    'nullptr', 'NULL', 'size_t', 'string', 'vector', 'pair', 'map', 'set'
  ]);
  const tokenRegex = isPy
    ? /(#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b0[xX][0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*(?=\s*\()|\b[A-Za-z_]\w*\b)/g
    : /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[ \t]*(?:include|define|ifdef|ifndef|endif|pragma|if|else|elif|undef)\b|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|<[A-Za-z0-9_./-]+\.h>|\b0[xX][0-9a-fA-F]+\b|\b\d+(?:\.\d+)?[uUlLfF]*\b|\b[A-Za-z_]\w*(?=\s*\()|\b[A-Za-z_]\w*\b)/g;

  let result = '';
  let lastIndex = 0;
  let match;
  while ((match = tokenRegex.exec(code)) !== null) {
    result += escapeHtml(code.slice(lastIndex, match.index));
    const tok = match[0];
    const escaped = escapeHtml(tok);
    if (tok.startsWith('/*') || tok.startsWith('//') || (isPy && tok.startsWith('#'))) {
      result += `<span class="tok-com">${escaped}</span>`;
    } else if (tok.startsWith('#')) {
      result += `<span class="tok-pre">${escaped}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'") || (tok.startsWith('<') && tok.endsWith('>'))) {
      result += `<span class="tok-str">${escaped}</span>`;
    } else if (/^\d/.test(tok)) {
      result += `<span class="tok-num">${escaped}</span>`;
    } else if (ctrlKeywords.has(tok)) {
      result += `<span class="tok-ctrl">${escaped}</span>`;
    } else if (typeKeywords.has(tok)) {
      result += `<span class="tok-type">${escaped}</span>`;
    } else if (/^[A-Za-z_]\w*$/.test(tok) && /^\s*\(/.test(code.slice(tokenRegex.lastIndex))) {
      result += `<span class="tok-fn">${escaped}</span>`;
    } else {
      result += escaped;
    }
    lastIndex = tokenRegex.lastIndex;
  }
  result += escapeHtml(code.slice(lastIndex));
  return result;
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function stripAntiAiDirectives(markdown) {
  return String(markdown || '')
    .replace(/:::anti-ai\[[^\]]*\][\s\S]*?:::/gi, '')
    .replace(/:::anti-ai\s*[\s\S]*?:::/gi, '');
}

function renderMarkdown(markdown) {
  const src = stripAntiAiDirectives(markdown).replace(/\r\n/g, '\n');
  if (!src.trim()) {
    return '';
  }

  const lines = src.split('\n');
  const html = [];
  let inCode = false;
  let codeLang = '';
  let codeBuf = [];
  let listType = null; // 'ul' | 'ol'
  let inQuote = false;
  let quoteBuf = [];

  const closeList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };
  const closeQuote = () => {
    if (inQuote) {
      html.push(`<blockquote>${renderMarkdown(quoteBuf.join('\n'))}</blockquote>`);
      inQuote = false;
      quoteBuf = [];
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = line.match(/^\s*```(.*)$/);
    if (fence) {
      closeQuote();
      if (!inCode) {
        closeList();
        inCode = true;
        codeLang = fence[1].trim();
        codeBuf = [];
      } else {
        const langClass = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : '';
        html.push(`<pre><code${langClass}>${highlightCode(codeBuf.join('\n'), codeLang)}</code></pre>`);
        inCode = false;
        codeLang = '';
        codeBuf = [];
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }

    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      closeList();
      inQuote = true;
      quoteBuf.push(quoteMatch[1]);
      continue;
    }
    closeQuote();

    // Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      closeList();
      const headers = splitTableRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      i -= 1;
      html.push(
        `<table><thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join('')}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInlineMarkdown(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      );
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        closeList();
        html.push('<ul>');
        listType = 'ul';
      }
      html.push(`<li>${renderInlineMarkdown(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (olMatch) {
      if (listType !== 'ol') {
        closeList();
        html.push('<ol>');
        listType = 'ol';
      }
      html.push(`<li>${renderInlineMarkdown(olMatch[1])}</li>`);
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) {
      closeList();
      html.push('<hr>');
      continue;
    }

    const displayMath = line.trim().match(/^\$\$((?:(?!\$\$).)+)\$\$$/);
    if (displayMath) {
      closeList();
      html.push(`<div class="math-display">\\[${escapeHtml(displayMath[1].trim())}\\]</div>`);
      continue;
    }

    if (!line.trim()) {
      closeList();
      continue;
    }

    closeList();
    html.push(`<p>${renderInlineMarkdown(line)}</p>`);
  }

  closeQuote();
  closeList();
  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
  }
  return html.join('\n');
}

module.exports = {
  escapeHtml,
  resolveLuoguImageUrl,
  renderInlineMarkdown,
  highlightCode,
  renderMarkdown
};
