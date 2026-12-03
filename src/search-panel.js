// Custom Chinese Find & Replace panel built on @codemirror/search (zero new dependencies).

import {
  SearchQuery,
  getSearchQuery,
  setSearchQuery,
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
  closeSearchPanel,
  openSearchPanel,
  searchPanelOpen,
} from '@codemirror/search';

const MAX_COUNTED_MATCHES = 1000;

/**
 * Count matches for the current SearchQuery and find the 1-based index
 * of the match at or intersecting the main selection.
 */
export function countSearchMatches(state, query, maxCount = MAX_COUNTED_MATCHES) {
  if (!query || !query.search || !query.valid) {
    return { total: 0, current: 0, capped: false };
  }

  const cursor = query.getCursor(state.doc);
  const sel = state.selection.main;
  let total = 0;
  let current = 0;
  let capped = false;

  let next = cursor.next();
  while (!next.done) {
    total++;
    const { from, to } = next.value;
    if (!current && from === sel.from && to === sel.to) {
      current = total;
    } else if (!current && from >= sel.from && to <= sel.to) {
      current = total;
    }
    if (total >= maxCount) {
      capped = true;
      break;
    }
    next = cursor.next();
  }

  return { total, current, capped };
}

/**
 * Format match counter label in Chinese.
 */
export function formatMatchCount({ hasQuery, valid, total, current, capped }) {
  if (!hasQuery) return '';
  if (!valid) return '正则无效';
  if (total === 0) return '无匹配';
  const totalText = capped ? `${total}+` : String(total);
  return current > 0 ? `${current} / ${totalText}` : `共 ${totalText} 处`;
}

let pendingOpenWithReplace = false;

/**
 * Open the search panel with the replace row expanded.
 */
export function openReplacePanel(view) {
  if (!view) return false;
  pendingOpenWithReplace = true;
  if (!searchPanelOpen(view.state)) {
    openSearchPanel(view);
  } else {
    const panelEl = view.dom.querySelector('.md-search-panel');
    if (panelEl) {
      panelEl.classList.add('has-replace');
      const toggleBtn = panelEl.querySelector('[data-search-toggle-replace]');
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'true');
      const replaceInput = panelEl.querySelector('input[name="replace"]');
      if (replaceInput) {
        replaceInput.focus();
        replaceInput.select();
      }
    }
  }
  return true;
}

/**
 * Panel constructor passed to `search({ createPanel: createChineseSearchPanel, top: true })`.
 */
export function createChineseSearchPanel(view) {
  let query = getSearchQuery(view.state);
  let showReplace = pendingOpenWithReplace || Boolean(query.replace);
  pendingOpenWithReplace = false;

  const dom = document.createElement('div');
  dom.className = `md-search-panel${showReplace ? ' has-replace' : ''}`;
  dom.setAttribute('role', 'region');
  dom.setAttribute('aria-label', '查找与替换');

  // --- Row 1: Find ---
  const findRow = document.createElement('div');
  findRow.className = 'md-search-row';

  const toggleReplaceBtn = document.createElement('button');
  toggleReplaceBtn.type = 'button';
  toggleReplaceBtn.className = 'md-search-icon-btn md-search-chevron';
  toggleReplaceBtn.dataset.searchToggleReplace = '1';
  toggleReplaceBtn.title = '展开 / 收起替换';
  toggleReplaceBtn.setAttribute('aria-label', '展开或收起替换栏');
  toggleReplaceBtn.setAttribute('aria-expanded', showReplace ? 'true' : 'false');
  toggleReplaceBtn.innerHTML =
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 6 15 12 9 18"/></svg>';

  const findInput = document.createElement('input');
  findInput.type = 'text';
  findInput.name = 'search';
  findInput.className = 'md-search-input';
  findInput.placeholder = '查找…';
  findInput.setAttribute('aria-label', '查找内容');
  findInput.setAttribute('main-field', 'true');
  findInput.value = query.search;

  const countBadge = document.createElement('span');
  countBadge.className = 'md-search-count';
  countBadge.setAttribute('aria-live', 'polite');

  const makeToggle = (label, title, initial) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `md-search-flag${initial ? ' active' : ''}`;
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute('aria-pressed', initial ? 'true' : 'false');
    return btn;
  };

  const caseBtn = makeToggle('Aa', '区分大小写', query.caseSensitive);
  const wordBtn = makeToggle('ab', '全词匹配', query.wholeWord);
  const regexBtn = makeToggle('.*', '使用正则表达式', query.regexp);

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'md-search-icon-btn';
  prevBtn.title = '上一个匹配 (Shift+Enter)';
  prevBtn.setAttribute('aria-label', '上一个匹配');
  prevBtn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="18 15 12 9 6 15"/></svg>';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'md-search-icon-btn';
  nextBtn.title = '下一个匹配 (Enter)';
  nextBtn.setAttribute('aria-label', '下一个匹配');
  nextBtn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'md-search-icon-btn md-search-close';
  closeBtn.title = '关闭 (Esc)';
  closeBtn.setAttribute('aria-label', '关闭查找面板');
  closeBtn.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  findRow.append(
    toggleReplaceBtn,
    findInput,
    countBadge,
    caseBtn,
    wordBtn,
    regexBtn,
    prevBtn,
    nextBtn,
    closeBtn,
  );

  // --- Row 2: Replace ---
  const replaceRow = document.createElement('div');
  replaceRow.className = 'md-search-row md-search-replace-row';

  const spacer = document.createElement('span');
  spacer.className = 'md-search-spacer';
  spacer.setAttribute('aria-hidden', 'true');

  const replaceInput = document.createElement('input');
  replaceInput.type = 'text';
  replaceInput.name = 'replace';
  replaceInput.className = 'md-search-input';
  replaceInput.placeholder = '替换为…';
  replaceInput.setAttribute('aria-label', '替换为');
  replaceInput.value = query.replace;

  const replaceBtn = document.createElement('button');
  replaceBtn.type = 'button';
  replaceBtn.className = 'md-search-action-btn';
  replaceBtn.textContent = '替换';
  replaceBtn.title = '替换当前匹配 (Enter)';

  const replaceAllBtn = document.createElement('button');
  replaceAllBtn.type = 'button';
  replaceAllBtn.className = 'md-search-action-btn';
  replaceAllBtn.textContent = '全部替换';
  replaceAllBtn.title = '替换所有匹配项';

  replaceRow.append(spacer, replaceInput, replaceBtn, replaceAllBtn);
  dom.append(findRow, replaceRow);

  function buildQuery() {
    return new SearchQuery({
      search: findInput.value,
      replace: replaceInput.value,
      caseSensitive: caseBtn.classList.contains('active'),
      wholeWord: wordBtn.classList.contains('active'),
      regexp: regexBtn.classList.contains('active'),
    });
  }

  function updateCount(state) {
    const activeQuery = getSearchQuery(state);
    const hasQuery = activeQuery.search.length > 0;
    const stats = countSearchMatches(state, activeQuery);
    countBadge.textContent = formatMatchCount({
      hasQuery,
      valid: activeQuery.valid,
      ...stats,
    });
    countBadge.classList.toggle('is-empty', hasQuery && (!activeQuery.valid || stats.total === 0));
    findInput.classList.toggle('is-invalid', hasQuery && !activeQuery.valid);
  }

  function commitQuery() {
    const nextQuery = buildQuery();
    if (!nextQuery.eq(query)) {
      query = nextQuery;
      view.dispatch({ effects: setSearchQuery.of(query) });
    }
    updateCount(view.state);
  }

  function syncFromState(state) {
    const stateQuery = getSearchQuery(state);
    if (!stateQuery.eq(query)) {
      query = stateQuery;
      if (document.activeElement !== findInput) findInput.value = query.search;
      if (document.activeElement !== replaceInput) replaceInput.value = query.replace;
      caseBtn.classList.toggle('active', query.caseSensitive);
      caseBtn.setAttribute('aria-pressed', query.caseSensitive ? 'true' : 'false');
      wordBtn.classList.toggle('active', query.wholeWord);
      wordBtn.setAttribute('aria-pressed', query.wholeWord ? 'true' : 'false');
      regexBtn.classList.toggle('active', query.regexp);
      regexBtn.setAttribute('aria-pressed', query.regexp ? 'true' : 'false');
    }
    updateCount(state);
  }

  toggleReplaceBtn.addEventListener('click', () => {
    showReplace = !showReplace;
    dom.classList.toggle('has-replace', showReplace);
    toggleReplaceBtn.setAttribute('aria-expanded', showReplace ? 'true' : 'false');
    if (showReplace) {
      replaceInput.focus();
      replaceInput.select();
    } else {
      findInput.focus();
    }
  });

  findInput.addEventListener('input', commitQuery);
  replaceInput.addEventListener('input', commitQuery);

  for (const btn of [caseBtn, wordBtn, regexBtn]) {
    btn.addEventListener('click', () => {
      const next = !btn.classList.contains('active');
      btn.classList.toggle('active', next);
      btn.setAttribute('aria-pressed', next ? 'true' : 'false');
      commitQuery();
    });
  }

  prevBtn.addEventListener('click', () => {
    commitQuery();
    findPrevious(view);
  });

  nextBtn.addEventListener('click', () => {
    commitQuery();
    findNext(view);
  });

  replaceBtn.addEventListener('click', () => {
    commitQuery();
    replaceNext(view);
  });

  replaceAllBtn.addEventListener('click', () => {
    commitQuery();
    replaceAll(view);
  });

  closeBtn.addEventListener('click', () => {
    closeSearchPanel(view);
    view.focus();
  });

  dom.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearchPanel(view);
      view.focus();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      commitQuery();
      if (e.target === replaceInput) {
        replaceNext(view);
      } else if (e.shiftKey) {
        findPrevious(view);
      } else {
        findNext(view);
      }
    }
  });

  updateCount(view.state);

  return {
    top: true,
    dom,
    mount() {
      if (showReplace && findInput.value) {
        replaceInput.focus();
        replaceInput.select();
      } else {
        findInput.focus();
        findInput.select();
      }
      updateCount(view.state);
    },
    update(update) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.transactions.some((tr) => tr.effects.length > 0)
      ) {
        syncFromState(update.state);
      }
    },
  };
}
