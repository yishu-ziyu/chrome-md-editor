#!/usr/bin/env node
/**
 * Regression QA for the split-pane resizer.
 * Verifies: drag accuracy, no leftover inline styles, single-view switching
 * without blank panes, ratio persistence and double-click reset.
 * Exits non-zero on any failed assertion.
 */
import path from 'node:path';
import http from 'node:http';
import fs from 'node:fs';
import { chromium } from 'playwright';

let failed = 0;
function check(name, cond, detail = '') {
  const ok = !!cond;
  if (!ok) failed++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  return ok;
}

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
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) pageErrors.push(m.text()); });

  await page.goto(`http://127.0.0.1:${PORT}/src/editor.html?i=rz-${Date.now()}`);
  await page.waitForSelector('#editorContainer .cm-editor', { state: 'attached' });
  // 首次引导遮罩会盖住整页，先关掉才能拖到分隔条
  await page.evaluate(() => document.getElementById('onboardingOverlay')?.remove());
  await page.waitForTimeout(400);

  console.log('1 初始状态');
  let g = await geom(page);
  check('初始为双栏且两面板都存在', g.mode === 'split' && g.editor.w > 0 && g.preview.w > 0, `editor=${g.editor.w} preview=${g.preview.w}`);
  check('无内联 flex 泄漏', g.inlineFlex.every((v) => v === ''), JSON.stringify(g.inlineFlex));
  const initialDelta = Math.abs(g.editor.w - g.preview.w);
  check('初始接近等分', initialDelta <= 2, `差 ${initialDelta}px`);

  console.log('2 拖拽到约 70%');
  const rz = await page.locator('#resizer').boundingBox();
  const target = 240 + Math.round((1400 - 240) * 0.7);
  await page.mouse.move(rz.x + 2, 450);
  await page.mouse.down();
  const t0 = Date.now();
  for (let i = 1; i <= 60; i++) await page.mouse.move(rz.x + 2 + ((target - rz.x - 2) * i) / 60, 450);
  const dragMs = Date.now() - t0;
  await page.mouse.up();
  await page.waitForTimeout(250);
  g = await geom(page);
  const area = g.preview.right - g.editor.x;
  const ratio = g.editor.w / area;
  check('拖拽跟随光标（≤4px）', Math.abs(g.resizer.x + 2 - target) <= 4, `resizer.x=${g.resizer.x} target=${target}`);
  check('拖拽不卡顿（60 步 < 3s）', dragMs < 3000, `${dragMs}ms`);
  check('无内联 flex 泄漏', g.inlineFlex.every((v) => v === ''), JSON.stringify(g.inlineFlex));
  check('比例落在 0.65–0.75', ratio > 0.65 && ratio < 0.75, ratio.toFixed(3));
  check('最终位置未被跳过（CSS 变量与最终比例一致）', Math.abs(parseFloat(g.vars[0]) - ratio * 100) < 1, `vars=${g.vars[0]} 实测=${(ratio * 100).toFixed(1)}`);
  check('比例已落盘', g.stored !== null && Math.abs(parseFloat(g.stored) - ratio) < 0.01, g.stored);
  check('预览右缘贴住窗口右缘', Math.abs(g.preview.right - g.mainRight) <= 1, `${g.preview.right} vs ${g.mainRight}`);

  console.log('3 拖拽后切纯预览（回归点：不得残留空白）');
  await page.click('.view-btn[data-mode="preview"]');
  await page.waitForTimeout(300);
  g = await geom(page);
  check('预览铺满编辑区（空白 ≤1px）', g.mainRight - g.preview.right <= 1, `空白 ${g.mainRight - g.preview.right}px`);

  console.log('4 切纯编辑');
  await page.click('.view-btn[data-mode="edit"]');
  await page.waitForTimeout(300);
  g = await geom(page);
  check('编辑区铺满编辑区', g.mainRight - g.editor.right <= 1, `空白 ${g.mainRight - g.editor.right}px`);

  console.log('5 回双栏：比例保持');
  await page.click('.view-btn[data-mode="split"]');
  await page.waitForTimeout(300);
  g = await geom(page);
  check('回双栏后比例不变', Math.abs(g.editor.w / (g.preview.right - g.editor.x) - ratio) < 0.02, `editor=${g.editor.w}`);
  check('切回后仍无内联 flex', g.inlineFlex.every((v) => v === ''), JSON.stringify(g.inlineFlex));

  console.log('6 刷新后比例持久化');
  await page.reload();
  await page.waitForSelector('#editorContainer .cm-editor', { state: 'attached' });
  await page.evaluate(() => document.getElementById('onboardingOverlay')?.remove());
  await page.waitForTimeout(400);
  g = await geom(page);
  check('刷新后比例保持', Math.abs(g.editor.w / (g.preview.right - g.editor.x) - ratio) < 0.02, `editor=${g.editor.w} stored=${g.stored}`);

  console.log('7 双击分隔条恢复等分');
  const rz2 = await page.locator('#resizer').boundingBox();
  await page.mouse.dblclick(rz2.x + 2, 450);
  await page.waitForTimeout(300);
  g = await geom(page);
  const delta = Math.abs(g.editor.w - g.preview.w);
  check('双击后回到等分（差 ≤2px）', delta <= 2, `editor=${g.editor.w} preview=${g.preview.w}`);
  check('等分已落盘 0.5', Math.abs(parseFloat(g.stored) - 0.5) < 0.001, g.stored);

  console.log('8 页面错误');
  check('无 JS 错误', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

  await browser.close();
  server.close();

  console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
  process.exit(failed === 0 ? 0 : 1);
})();