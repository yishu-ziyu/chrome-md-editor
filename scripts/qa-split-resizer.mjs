// 上游移植分支专用：只验证分栏修复本身（不依赖本 fork 的新 UI）
import path from 'node:path';
import http from 'node:http';
import fs from 'node:fs';
import { chromium } from 'playwright';

const PORT = 8971;
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/src/editor.html';
  const file = path.join(process.cwd(), 'dist', p);
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('nf'); }
    res.writeHead(200, { 'Content-Type': (MIME[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(buf);
  });
});

const geom = (page) => page.evaluate(() => {
  const r = (id) => { const e = document.getElementById(id); const q = e.getBoundingClientRect(); return { x: Math.round(q.x), right: Math.round(q.right), w: Math.round(q.width) }; };
  const main = document.getElementById('editorMain');
  return {
    mode: main.dataset.mode,
    editor: r('editorPanel'),
    preview: r('previewPanel'),
    resizer: r('resizer'),
    mainRight: Math.round(main.getBoundingClientRect().right),
    inlineFlex: [document.getElementById('editorPanel').style.flex, document.getElementById('previewPanel').style.flex],
    vars: [main.style.getPropertyValue('--split-editor-grow'), main.style.getPropertyValue('--split-preview-grow')],
    stored: localStorage.getItem('md-editor-split-ratio'),
  };
});

(async () => {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });

  await page.goto(`http://127.0.0.1:${PORT}/src/editor.html?i=rz-${Date.now()}`);
  await page.waitForSelector('#editorContainer .cm-editor', { state: 'attached' });
  // 首次引导遮罩会盖住整页，先关掉才能拖到分隔条
  await page.evaluate(() => document.getElementById('onboardingOverlay')?.remove());
  await page.waitForTimeout(400);

  let g = await geom(page);
  console.log('1 初始:', JSON.stringify({ mode: g.mode, editor: g.editor.w, preview: g.preview.w, vars: g.vars }));

  const rz = await page.locator('#resizer').boundingBox();
  await page.mouse.move(rz.x + 2, 450);
  await page.mouse.down();
  const t0 = Date.now();
  for (let i = 1; i <= 60; i++) await page.mouse.move(rz.x + 2 + i * 4, 450);
  const ms = Date.now() - t0;
  await page.mouse.up();
  await page.waitForTimeout(250);
  g = await geom(page);
  const area = g.preview.right - g.editor.x;
  console.log(`2 拖拽 60 步耗时 ${ms}ms →`);
  console.log('   editor=' + g.editor.w, `ratio=${(g.editor.w / area).toFixed(3)}`, 'preview right=' + g.preview.right, 'mainRight=' + g.mainRight);
  console.log('   inlineFlex=' + JSON.stringify(g.inlineFlex), 'vars=' + JSON.stringify(g.vars), 'stored=' + g.stored);

  await page.click('.view-btn[data-mode="preview"]');
  await page.waitForTimeout(300);
  g = await geom(page);
  console.log('3 切纯预览:', 'mode=' + g.mode, 'preview w=' + g.preview.w, 'right=' + g.preview.right, 'mainRight=' + g.mainRight, '→ 空白=', g.mainRight - g.preview.right);

  await page.click('.view-btn[data-mode="edit"]');
  await page.waitForTimeout(300);
  g = await geom(page);
  console.log('4 切纯编辑:', 'editor w=' + g.editor.w, 'right=' + g.editor.right, 'mainRight=' + g.mainRight, '→ 空白=', g.mainRight - g.editor.right);

  await page.click('.view-btn[data-mode="split"]');
  await page.waitForTimeout(300);
  g = await geom(page);
  console.log('5 回双栏:', 'editor=' + g.editor.w, 'preview=' + g.preview.w, 'vars=' + JSON.stringify(g.vars));

  await page.reload();
  await page.waitForSelector('#editorContainer .cm-editor', { state: 'attached' });
  await page.evaluate(() => document.getElementById('onboardingOverlay')?.remove());
  await page.waitForTimeout(400);
  g = await geom(page);
  console.log('6 刷新后比例保持:', 'editor=' + g.editor.w, 'vars=' + JSON.stringify(g.vars), 'stored=' + g.stored);

  console.log('ERRORS', errors.length ? errors : 'none');
  await browser.close();
  server.close();
})();