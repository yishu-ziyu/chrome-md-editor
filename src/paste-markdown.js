// Smart clipboard rich-HTML -> Markdown conversion for pasting web/doc content.
// Kept separate from src/html-to-markdown.js (which preserves raw inline tags for WYSIWYG round-trip).

import { normalizeMarkdown } from './html-to-markdown.js';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

const SEMANTIC_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'del', 's', 'strike',
  'a', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'img', 'hr', 'mark',
]);

const SKIP_TAGS = new Set([
  'script', 'style', 'noscript', 'iframe', 'object', 'embed',
  'form', 'meta', 'link', 'title', 'head', 'svg', 'canvas', 'template',
]);

function defaultParseHtml(html) {
  const parser = new DOMParser();
  return parser.parseFromString(html, 'text/html');
}

function isSafeLinkUrl(rawUrl) {
  const v = String(rawUrl || '').trim();
  if (!v) return false;
  const lower = v.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('file:') ||
    lower.startsWith('chrome:')
  ) {
    return false;
  }
  return /^(?:https?:\/\/|mailto:|#|\/)/i.test(v);
}

function isSafeImageUrl(rawUrl) {
  const v = String(rawUrl || '').trim();
  if (!v) return false;
  return /^https?:\/\//i.test(v);
}

function looksLikeMarkdownPlainText(plainText) {
  const text = String(plainText || '').trim();
  if (!text) return false;
  if (/^```/m.test(text)) return true;
  if (/^#{1,6}\s+\S/m.test(text)) return true;
  if (/^\s*[-*+]\s+\[[ xX]\]\s/m.test(text)) return true;
  if (/\[[^\]]+\]\(https?:\/\/[^)]+\)/.test(text)) return true;
  return false;
}

function isCodeEditorHtml(body) {
  if (!body) return false;
  // VS Code, JetBrains, and terminal copies wrap plain text in styled divs/spans with monospace font
  const children = Array.from(body.children || []);
  if (children.length === 1) {
    const first = children[0];
    const style = String(first.getAttribute?.('style') || '').toLowerCase();
    if (
      first.tagName?.toLowerCase() === 'div' &&
      (style.includes('monospace') || style.includes('menlo') || style.includes('consolas') || style.includes('fira code')) &&
      !first.querySelector('a, ul, ol, table, blockquote, h1, h2, h3, h4, h5, h6, strong, em')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Decide whether clipboard HTML carries meaningful rich formatting that should
 * be converted to Markdown instead of falling back to plain text.
 */
export function shouldConvertClipboardHtml(html, plainText = '', parseHtml = defaultParseHtml) {
  const rawHtml = String(html || '').trim();
  if (!rawHtml) return false;
  if (looksLikeMarkdownPlainText(plainText)) return false;

  const doc = parseHtml(rawHtml);
  const body = doc?.body;
  if (!body) return false;
  if (isCodeEditorHtml(body)) return false;

  // Check if any meaningful semantic HTML tag exists
  const elements = Array.from(body.querySelectorAll('*'));
  for (const el of elements) {
    const tag = String(el.tagName || '').toLowerCase();
    if (SEMANTIC_TAGS.has(tag)) {
      if (tag === 'a' && !isSafeLinkUrl(el.getAttribute?.('href'))) continue;
      if (tag === 'img' && !isSafeImageUrl(el.getAttribute?.('src'))) continue;
      return true;
    }
  }

  // Multiple paragraphs also count as structured rich text
  const paragraphs = body.querySelectorAll('p');
  if (paragraphs.length >= 2) return true;

  return false;
}

function escapeTableCell(text) {
  return String(text || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function buildFence(code) {
  const matches = String(code || '').match(/`{3,}/g);
  const maxLen = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  return '`'.repeat(Math.max(3, maxLen + 1));
}

function convertClipboardNode(node, listDepth = 0) {
  if (!node) return '';
  if (node.nodeType === TEXT_NODE) {
    return node.textContent || '';
  }
  if (node.nodeType !== ELEMENT_NODE) return '';

  const tag = String(node.tagName || '').toLowerCase();
  if (SKIP_TAGS.has(tag)) return '';

  const children = (depth = listDepth) =>
    Array.from(node.childNodes || [])
      .map((child) => convertClipboardNode(child, depth))
      .join('');

  switch (tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Number(tag[1]);
      const text = children().replace(/\s+/g, ' ').trim();
      return text ? `${'#'.repeat(level)} ${text}\n\n` : '';
    }
    case 'p': {
      const text = children().trim();
      return text ? `${text}\n\n` : '';
    }
    case 'br':
      return '\n';
    case 'hr':
      return '---\n\n';
    case 'strong':
    case 'b': {
      const text = children().trim();
      return text ? `**${text}**` : '';
    }
    case 'em':
    case 'i': {
      const text = children().trim();
      return text ? `*${text}*` : '';
    }
    case 'del':
    case 's':
    case 'strike': {
      const text = children().trim();
      return text ? `~~${text}~~` : '';
    }
    case 'mark': {
      const text = children().trim();
      return text ? `<mark>${text}</mark>` : '';
    }
    case 'code': {
      if (node.parentElement && String(node.parentElement.tagName || '').toLowerCase() === 'pre') {
        return node.textContent || '';
      }
      const text = node.textContent || '';
      if (!text) return '';
      if (text.includes('`')) {
        return `\`\` ${text} \`\``;
      }
      return `\`${text}\``;
    }
    case 'pre': {
      const codeEl = node.querySelector?.('code');
      const rawClass = codeEl?.className || node.className || '';
      const langMatch = String(rawClass).match(/(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/);
      const lang = langMatch ? langMatch[1] : '';
      const code = (codeEl ? codeEl.textContent : node.textContent) || '';
      const trimmed = code.replace(/^\n+|\n+$/g, '');
      const fence = buildFence(trimmed);
      return `${fence}${lang}\n${trimmed}\n${fence}\n\n`;
    }
    case 'blockquote': {
      const text = children().trim();
      if (!text) return '';
      return (
        text
          .split('\n')
          .map((line) => (line.trim() ? `> ${line}` : '>'))
          .join('\n') + '\n\n'
      );
    }
    case 'ul':
    case 'ol': {
      const isOrdered = tag === 'ol';
      const indent = '  '.repeat(listDepth);
      let idx = 1;
      let out = '';
      for (const child of Array.from(node.children || [])) {
        if (String(child.tagName || '').toLowerCase() !== 'li') continue;
        const checkbox = child.querySelector?.('input[type="checkbox"]');
        let prefix = isOrdered ? `${idx}. ` : '- ';
        if (!isOrdered && checkbox) {
          prefix = checkbox.checked ? '- [x] ' : '- [ ] ';
        }
        const parts = [];
        const nestedLists = [];
        for (const liChild of Array.from(child.childNodes || [])) {
          const childTag = String(liChild.tagName || '').toLowerCase();
          if (childTag === 'input') continue;
          if (childTag === 'ul' || childTag === 'ol') {
            nestedLists.push(convertClipboardNode(liChild, listDepth + 1));
          } else {
            parts.push(convertClipboardNode(liChild, listDepth));
          }
        }
        const itemText = parts.join('').replace(/\n{2,}/g, '\n').trim();
        out += `${indent}${prefix}${itemText}\n`;
        for (const nested of nestedLists) {
          out += nested;
        }
        idx++;
      }
      return listDepth === 0 ? `${out}\n` : out;
    }
    case 'li':
      return children().trim();
    case 'a': {
      const href = node.getAttribute?.('href') || '';
      const text = children().trim();
      if (!isSafeLinkUrl(href)) return text;
      const label = text || href;
      return `[${label}](${href.trim()})`;
    }
    case 'img': {
      const src = node.getAttribute?.('src') || '';
      const alt = (node.getAttribute?.('alt') || '').trim();
      if (!isSafeImageUrl(src)) return alt;
      return `![${alt}](${src.trim()})`;
    }
    case 'table': {
      const rows = Array.from(node.querySelectorAll?.('tr') || []);
      if (rows.length === 0) return children();
      let result = '';
      rows.forEach((row, rowIndex) => {
        const cells = Array.from(row.querySelectorAll?.('th, td') || []);
        if (cells.length === 0) return;
        const rendered = cells.map((c) => escapeTableCell(convertClipboardNode(c, 0)));
        result += `| ${rendered.join(' | ')} |\n`;
        if (rowIndex === 0) {
          result += `| ${cells.map(() => '---').join(' | ')} |\n`;
        }
      });
      return result ? `${result}\n` : '';
    }
    case 'div':
    case 'section':
    case 'article':
    case 'main':
    case 'header':
    case 'footer': {
      const text = children();
      if (!text.trim()) return '';
      return text.endsWith('\n') ? `${text}\n` : `${text}\n\n`;
    }
    default:
      // Unwrap decorative <span>, <font>, etc. cleanly without leaking raw HTML
      return children();
  }
}

/**
 * Convert clipboard HTML into clean, safe Markdown.
 * Always runs `sanitizeHtml` first when provided so malicious tags/handlers are stripped.
 */
export function clipboardHtmlToMarkdown(
  html,
  { sanitizeHtml = null, parseHtml = defaultParseHtml } = {},
) {
  const safeHtml = typeof sanitizeHtml === 'function' ? sanitizeHtml(String(html || '')) : String(html || '');
  const doc = parseHtml(safeHtml);
  if (!doc?.body) return '';
  return normalizeMarkdown(convertClipboardNode(doc.body, 0));
}
