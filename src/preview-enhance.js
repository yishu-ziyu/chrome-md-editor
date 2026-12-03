// Preview enhancements:
// 1. GitHub-style Callouts (> [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION])
// 2. Preview code block syntax highlighting via existing @codemirror/language-data + @lezer/highlight
// 3. Mermaid diagram zoom & pan lightbox (mounted on document.body, outside contenteditable preview)

import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightTree, classHighlighter } from '@lezer/highlight';

export const CALLOUT_META = {
  note: { marker: 'NOTE', label: '说明' },
  tip: { marker: 'TIP', label: '提示' },
  important: { marker: 'IMPORTANT', label: '重要' },
  warning: { marker: 'WARNING', label: '警告' },
  caution: { marker: 'CAUTION', label: '警示' },
};

const CALLOUT_REGEX = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n?|[ \t]+)?/i;

/**
 * Markdown-it plugin transforming GitHub-style alert blockquotes into
 * `<blockquote class="md-callout md-callout-<type>">` with a `.md-callout-title` header.
 * Uses only `blockquote`, `p`, and `class` so it passes strict DOMPurify without data-* or inline styles.
 */
export function calloutPlugin(md) {
  md.core.ruler.after('block', 'github-callouts', (state) => {
    const tokens = state.tokens;

    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'blockquote_open') continue;

      const openIdx = i;
      const pOpenIdx = openIdx + 1;
      const inlineIdx = openIdx + 2;
      if (
        !tokens[pOpenIdx] ||
        tokens[pOpenIdx].type !== 'paragraph_open' ||
        !tokens[inlineIdx] ||
        tokens[inlineIdx].type !== 'inline'
      ) {
        continue;
      }

      const inlineToken = tokens[inlineIdx];
      const match = inlineToken.content.match(CALLOUT_REGEX);
      if (!match) continue;

      const type = match[1].toLowerCase();
      const meta = CALLOUT_META[type];
      if (!meta) continue;

      tokens[openIdx].attrJoin('class', `md-callout md-callout-${type}`);

      // Strip the `[!TYPE]` marker from inline content and its first text child
      const stripped = inlineToken.content.slice(match[0].length);
      inlineToken.content = stripped;

      // Insert `<p class="md-callout-title">Label</p>` right after blockquote_open
      const titleOpen = new state.Token('paragraph_open', 'p', 1);
      titleOpen.attrSet('class', 'md-callout-title');
      const titleInline = new state.Token('inline', '', 0);
      titleInline.content = meta.label;
      titleInline.children = [];
      const titleClose = new state.Token('paragraph_close', 'p', -1);

      if (!stripped.trim()) {
        // The first paragraph only contained `[!TYPE]`; replace it with the callout title
        tokens.splice(pOpenIdx, 3, titleOpen, titleInline, titleClose);
      } else {
        tokens.splice(pOpenIdx, 0, titleOpen, titleInline, titleClose);
        i += 3;
      }
    }
  });
}

// ==========================================
// Preview Code Block Highlighting (Lezer)
// ==========================================
const loadedParserCache = new Map();

async function getLanguageParser(langName) {
  const key = String(langName || '').trim().toLowerCase();
  if (!key || key === 'mermaid' || key === 'text' || key === 'plaintext' || key === 'txt') {
    return null;
  }
  if (loadedParserCache.has(key)) {
    return loadedParserCache.get(key);
  }

  const desc = LanguageDescription.matchLanguageName(languages, key, true);
  if (!desc) {
    loadedParserCache.set(key, null);
    return null;
  }

  try {
    const support = await desc.load();
    const parser = support?.language?.parser || null;
    loadedParserCache.set(key, parser);
    return parser;
  } catch {
    loadedParserCache.set(key, null);
    return null;
  }
}

/**
 * Highlight raw code into an array of `{ text, className }` segments using Lezer.
 * Pure helper usable in both browser DOM and Node unit tests.
 */
export async function tokenizeCodeBlock(code, langName) {
  const text = String(code || '');
  const parser = await getLanguageParser(langName);
  if (!parser || !text) {
    return [{ text, className: '' }];
  }

  const tree = parser.parse(text);
  const segments = [];
  let pos = 0;

  highlightTree(tree, classHighlighter, (from, to, cls) => {
    if (from > pos) {
      segments.push({ text: text.slice(pos, from), className: '' });
    }
    if (to > from) {
      segments.push({ text: text.slice(from, to), className: cls });
    }
    pos = to;
  });

  if (pos < text.length) {
    segments.push({ text: text.slice(pos), className: '' });
  }

  return segments.length > 0 ? segments : [{ text, className: '' }];
}

/**
 * Apply Lezer syntax highlighting to all non-Mermaid fenced code blocks inside `container`.
 * Uses DOM text nodes only (never `innerHTML`), keeping XSS boundary intact and
 * `codeEl.textContent` lossless for preview editing round-trips.
 */
export async function highlightPreviewCodeBlocks(container) {
  if (!container) return;
  const codeBlocks = Array.from(container.querySelectorAll('pre > code'));

  await Promise.all(
    codeBlocks.map(async (codeEl) => {
      const match = String(codeEl.className || '').match(/language-([a-zA-Z0-9_+#.-]+)/);
      if (!match) return;
      const lang = match[1].toLowerCase();
      if (lang === 'mermaid') return;

      const rawCode = codeEl.textContent || '';
      if (!rawCode || rawCode.length > 50000) return;

      const segments = await tokenizeCodeBlock(rawCode, lang);
      if (!codeEl.isConnected) return;
      if (segments.length === 1 && !segments[0].className) return;

      const frag = document.createDocumentFragment();
      for (const seg of segments) {
        if (seg.className) {
          const span = document.createElement('span');
          span.className = seg.className;
          span.textContent = seg.text;
          frag.appendChild(span);
        } else {
          frag.appendChild(document.createTextNode(seg.text));
        }
      }

      codeEl.textContent = '';
      codeEl.appendChild(frag);
      codeEl.classList.add('is-highlighted');
    }),
  );
}

// ==========================================
// Mermaid Zoom & Pan Lightbox
// ==========================================
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 4;

let lightboxEl = null;
let lightboxCleanup = null;

export function closeMermaidLightbox() {
  if (lightboxCleanup) {
    lightboxCleanup();
    lightboxCleanup = null;
  }
  if (lightboxEl) {
    lightboxEl.remove();
    lightboxEl = null;
  }
}

export function openMermaidLightbox(diagramEl) {
  const svg = diagramEl?.querySelector?.('svg');
  if (!svg) return;

  closeMermaidLightbox();

  const overlay = document.createElement('div');
  overlay.id = 'mermaidLightbox';
  overlay.className = 'mermaid-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Mermaid 图表预览');

  const toolbar = document.createElement('div');
  toolbar.className = 'mermaid-lightbox-toolbar';

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'mermaid-lightbox-btn';
  zoomOutBtn.textContent = '−';
  zoomOutBtn.title = '缩小';
  zoomOutBtn.setAttribute('aria-label', '缩小图表');

  const zoomLabel = document.createElement('span');
  zoomLabel.className = 'mermaid-lightbox-zoom';
  zoomLabel.textContent = '100%';

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'mermaid-lightbox-btn';
  zoomInBtn.textContent = '+';
  zoomInBtn.title = '放大';
  zoomInBtn.setAttribute('aria-label', '放大图表');

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'mermaid-lightbox-btn';
  resetBtn.textContent = '重置';
  resetBtn.title = '恢复默认比例与位置';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'mermaid-lightbox-btn mermaid-lightbox-close';
  closeBtn.textContent = '关闭';
  closeBtn.title = '关闭 (Esc)';

  toolbar.append(zoomOutBtn, zoomLabel, zoomInBtn, resetBtn, closeBtn);

  const stage = document.createElement('div');
  stage.className = 'mermaid-lightbox-stage';

  const canvas = document.createElement('div');
  canvas.className = 'mermaid-lightbox-canvas';

  const clonedSvg = svg.cloneNode(true);
  const oldId = svg.getAttribute('id');
  if (oldId) {
    const newId = `${oldId}-lightbox`;
    clonedSvg.setAttribute('id', newId);
    for (const styleEl of clonedSvg.querySelectorAll('style')) {
      styleEl.textContent = (styleEl.textContent || '').replaceAll(`#${oldId}`, `#${newId}`);
    }
  }

  // Give the cloned SVG concrete pixel dimensions so it never collapses inside flex layout
  const vb = svg.viewBox?.baseVal;
  const rect = svg.getBoundingClientRect();
  const naturalW = (vb && vb.width > 0 ? vb.width : rect.width) || 640;
  const naturalH = (vb && vb.height > 0 ? vb.height : rect.height) || 360;
  const maxW = Math.min(window.innerWidth * 0.84, 1200);
  const maxH = Math.min(window.innerHeight * 0.72, 800);
  const fitScale = Math.min(maxW / naturalW, maxH / naturalH, 1.5);
  const displayW = Math.max(240, Math.round(naturalW * fitScale));
  const displayH = Math.max(140, Math.round(naturalH * fitScale));
  clonedSvg.setAttribute('width', String(displayW));
  clonedSvg.setAttribute('height', String(displayH));
  clonedSvg.style.width = `${displayW}px`;
  clonedSvg.style.height = `${displayH}px`;
  clonedSvg.style.maxWidth = 'none';

  canvas.appendChild(clonedSvg);
  stage.appendChild(canvas);

  const hint = document.createElement('div');
  hint.className = 'mermaid-lightbox-hint';
  hint.textContent = '滚轮缩放 · 拖拽平移 · Esc 关闭';

  overlay.append(toolbar, stage, hint);
  document.body.appendChild(overlay);
  lightboxEl = overlay;

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let panning = false;
  let startX = 0;
  let startY = 0;
  let originTx = 0;
  let originTy = 0;

  const applyTransform = () => {
    canvas.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
    zoomLabel.textContent = `${Math.round(scale * 100)}%`;
  };

  const setZoom = (nextScale) => {
    scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextScale * 100) / 100));
    applyTransform();
  };

  zoomOutBtn.addEventListener('click', () => setZoom(scale - 0.25));
  zoomInBtn.addEventListener('click', () => setZoom(scale + 0.25));
  resetBtn.addEventListener('click', () => {
    scale = 1;
    tx = 0;
    ty = 0;
    applyTransform();
  });
  closeBtn.addEventListener('click', closeMermaidLightbox);

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target === stage) {
      closeMermaidLightbox();
    }
  });

  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.15 : -0.15;
      setZoom(scale + delta);
    },
    { passive: false },
  );

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    panning = true;
    startX = e.clientX;
    startY = e.clientY;
    originTx = tx;
    originTy = ty;
    canvas.setPointerCapture?.(e.pointerId);
    canvas.classList.add('is-panning');
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!panning) return;
    tx = originTx + (e.clientX - startX);
    ty = originTy + (e.clientY - startY);
    applyTransform();
  });

  const stopPan = (e) => {
    if (!panning) return;
    panning = false;
    if (e && canvas.hasPointerCapture?.(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    canvas.classList.remove('is-panning');
  };

  canvas.addEventListener('pointerup', stopPan);
  canvas.addEventListener('pointercancel', stopPan);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMermaidLightbox();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setZoom(scale + 0.25);
    } else if (e.key === '-') {
      e.preventDefault();
      setZoom(scale - 0.25);
    } else if (e.key === '0') {
      e.preventDefault();
      scale = 1;
      tx = 0;
      ty = 0;
      applyTransform();
    }
  };
  document.addEventListener('keydown', onKeyDown);
  lightboxCleanup = () => document.removeEventListener('keydown', onKeyDown);
  closeBtn.focus();
}
