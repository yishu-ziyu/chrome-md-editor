import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from './dom-helper.js';
import MarkdownIt from 'markdown-it';
import { EditorState } from '@codemirror/state';
import { SearchQuery } from '@codemirror/search';

import { extractHeadings, findActiveHeadingIndex } from '../src/outline.js';
import { countSearchMatches, formatMatchCount } from '../src/search-panel.js';
import { shouldConvertClipboardHtml, clipboardHtmlToMarkdown } from '../src/paste-markdown.js';
import { calloutPlugin, tokenizeCodeBlock } from '../src/preview-enhance.js';
import { htmlToMarkdown } from '../src/html-to-markdown.js';

function fixtureDocument(html) {
  return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document;
}

// ==========================================
// 1. Outline extraction & active heading
// ==========================================
test('extractHeadings parses ATX levels, strips inline syntax, and skips fenced code blocks', () => {
  const md = [
    '# **主标题** `v1`',
    '',
    '```bash',
    '# 这是代码块里的注释，不应进入大纲',
    '```',
    '',
    '## [链接标题](https://example.com) ##',
    '~~~md',
    '### 波浪围栏里的假标题',
    '~~~',
    '### 子节 *斜体*',
  ].join('\n');

  const headings = extractHeadings(md);
  assert.equal(headings.length, 3);
  assert.deepEqual(
    headings.map((h) => ({ level: h.level, text: h.text, line: h.line, index: h.index })),
    [
      { level: 1, text: '主标题 v1', line: 1, index: 0 },
      { level: 2, text: '链接标题', line: 7, index: 1 },
      { level: 3, text: '子节 斜体', line: 11, index: 2 },
    ],
  );
  assert.equal(md.slice(headings[1].from, headings[1].from + 2), '##');
  assert.equal(findActiveHeadingIndex(headings, 1), 0);
  assert.equal(findActiveHeadingIndex(headings, 6), 0);
  assert.equal(findActiveHeadingIndex(headings, 9), 1);
  assert.equal(findActiveHeadingIndex(headings, 11), 2);
});

// ==========================================
// 2. Chinese search panel match counting
// ==========================================
test('countSearchMatches & formatMatchCount report current/total, invalid regex, and caps', () => {
  const doc = 'Alpha beta alpha ALPHA\nalpha';
  const state = EditorState.create({
    doc,
    selection: { anchor: 11, head: 16 }, // selects second "alpha"
  });

  const ci = new SearchQuery({ search: 'alpha', caseSensitive: false });
  const ciStats = countSearchMatches(state, ci);
  assert.deepEqual(ciStats, { total: 4, current: 2, capped: false });
  assert.equal(formatMatchCount({ hasQuery: true, valid: ci.valid, ...ciStats }), '2 / 4');

  const cs = new SearchQuery({ search: 'alpha', caseSensitive: true });
  const csStats = countSearchMatches(state, cs);
  assert.deepEqual(csStats, { total: 2, current: 1, capped: false });

  const miss = new SearchQuery({ search: 'not-found' });
  assert.equal(
    formatMatchCount({ hasQuery: true, valid: miss.valid, ...countSearchMatches(state, miss) }),
    '无匹配',
  );

  const badRegex = new SearchQuery({ search: '[unclosed', regexp: true });
  assert.equal(
    formatMatchCount({ hasQuery: true, valid: badRegex.valid, ...countSearchMatches(state, badRegex) }),
    '正则无效',
  );
});

// ==========================================
// 3. Clipboard rich-HTML -> Markdown paste
// ==========================================
test('shouldConvertClipboardHtml distinguishes rich web HTML from IDE code copies and Markdown plain text', () => {
  assert.equal(
    shouldConvertClipboardHtml('<h2>标题</h2><p>包含<strong>加粗</strong></p>', '标题 包含加粗', fixtureDocument),
    true,
  );
  assert.equal(
    shouldConvertClipboardHtml(
      '<div style="color:#d4d4d4;font-family:Menlo, monospace"><span>const x = 1;</span></div>',
      'const x = 1;',
      fixtureDocument,
    ),
    false,
  );
  assert.equal(
    shouldConvertClipboardHtml('<p># 已经是 Markdown</p>', '# 已经是 Markdown', fixtureDocument),
    false,
  );
  assert.equal(
    shouldConvertClipboardHtml('<span>plain text</span>', 'plain text', fixtureDocument),
    false,
  );
});

test('clipboardHtmlToMarkdown converts semantic HTML cleanly and strips unsafe content and decorative wrappers', () => {
  const html = `
    <div class="article">
      <h2><span style="color:red">发布说明</span></h2>
      <p>支持 <strong>粗体</strong>、<em>斜体</em>、<a href="https://example.com">安全链接</a> 与 <a href="javascript:alert(1)">危险链接</a>。</p>
      <ul>
        <li>一级条目
          <ul><li>二级条目</li></ul>
        </li>
      </ul>
      <pre><code class="language-js">const a = 1;</code></pre>
      <script>window.__xss = 1;</script>
    </div>
  `;

  const md = clipboardHtmlToMarkdown(html, { parseHtml: fixtureDocument });
  assert.match(md, /^## 发布说明/m);
  assert.match(md, /\*\*粗体\*\*/);
  assert.match(md, /\*斜体\*/);
  assert.match(md, /\[安全链接\]\(https:\/\/example\.com\)/);
  assert.doesNotMatch(md, /javascript:/i);
  assert.doesNotMatch(md, /<span|<script|style=/i);
  assert.match(md, /- 一级条目\n  - 二级条目/);
  assert.match(md, /```js\nconst a = 1;\n```/);
});

// ==========================================
// 4. Callouts + Lezer code block highlighting
// ==========================================
test('calloutPlugin renders GitHub alerts cleanly and round-trips through htmlToMarkdown', () => {
  const md = new MarkdownIt({ html: true, breaks: true });
  md.use(calloutPlugin);

  const rendered = md.render('> [!WARNING]\n> 注意备份本地文件\n\n> 普通引用');
  assert.match(rendered, /<blockquote class="md-callout md-callout-warning">/);
  assert.match(rendered, /<p class="md-callout-title">警告<\/p>/);
  assert.doesNotMatch(rendered, /\[!WARNING\]/);
  assert.match(rendered, /<blockquote>\n<p>普通引用<\/p>/);

  const roundTripped = htmlToMarkdown(rendered, { parseHTML });
  assert.match(roundTripped, /> \[!WARNING\]\n> 注意备份本地文件/);
  assert.match(roundTripped, /> 普通引用/);
});

test('tokenizeCodeBlock highlights known languages losslessly and skips mermaid', async () => {
  const code = 'const count = 42; // answer';
  const segments = await tokenizeCodeBlock(code, 'javascript');
  assert.equal(segments.map((s) => s.text).join(''), code);
  assert.ok(segments.some((s) => s.className.includes('tok-keyword')), 'expected keyword token');
  assert.ok(segments.some((s) => s.className.includes('tok-comment')), 'expected comment token');

  const mermaidSegs = await tokenizeCodeBlock('graph LR\n  A --> B', 'mermaid');
  assert.deepEqual(mermaidSegs, [{ text: 'graph LR\n  A --> B', className: '' }]);
});

test('all mermaid.initialize calls keep strict security and disable htmlLabels so SVG text survives DOMPurify', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/editor.js', import.meta.url), 'utf8');
  const blocks = [...src.matchAll(/mermaid\.initialize\(\{[\s\S]*?\}\);/g)].map((m) => m[0]);
  assert.ok(blocks.length >= 3, `expected at least 3 mermaid.initialize blocks, got ${blocks.length}`);
  for (const block of blocks) {
    assert.match(block, /securityLevel:\s*'strict'/);
    assert.match(block, /htmlLabels:\s*false/);
    assert.match(block, /flowchart:\s*\{\s*htmlLabels:\s*false\s*\}/);
  }
});
