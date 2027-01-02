'use strict';

const crypto = require('crypto');
const vscode = require('vscode');
const {
  BASE_URL,
  DIFFICULTIES,
  PROBLEM_TYPES,
  getDifficultyInfo,
  getTagTypeColor,
  getRecordStatusInfo,
  formatMemoryKb,
  isTerminalRecordStatus,
  extractRecordSubtasks
} = require('../api/luoguClient');
const { escapeHtml, renderMarkdown } = require('./markdownRenderer');

const MAX_STACK = 30;

function getViewColumn() {
  const value = vscode.workspace.getConfiguration('lg').get('webviewViewColumn', 'Beside');
  switch (value) {
    case 'Active':
      return vscode.ViewColumn.Active;
    case 'One':
      return vscode.ViewColumn.One;
    case 'Two':
      return vscode.ViewColumn.Two;
    default:
      return vscode.ViewColumn.Beside;
  }
}

function formatAcRate(accepted, submitted) {
  const sub = Number(submitted || 0);
  const acc = Number(accepted || 0);
  if (sub <= 0) {
    return '-';
  }
  return `${Math.round((acc / sub) * 100)}%`;
}

function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 10000) {
    return `${(num / 10000).toFixed(1)}w`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1)}k`;
  }
  return String(num);
}

class WorkspaceWebview {
  constructor(handlers = {}) {
    this._handlers = handlers || {};
    this._panel = null;
    this._currentView = null; // Real view only (never loading/error)
    this._displayKind = null; // 'loading' | 'error' | real kind
    this._historyStack = [];
    this._currentProblem = null;
    this._lastSubmission = null; // { record, ctx }
    this._currentFilters = { type: '', difficulty: '', tag: '', keyword: '', page: 1 };
    this._currentTrainingFilters = { type: 'official', keyword: '', page: 1 };
    this._trainingCategories = [];
    this._showListTags = false;
    this._sequence = { title: '', items: [] };
    this._tags = [];
  }

  get currentView() {
    return this._currentView;
  }

  get currentProblem() {
    return this._currentProblem;
  }

  get currentFilters() {
    return { ...this._currentFilters };
  }

  get currentTrainingFilters() {
    return { ...this._currentTrainingFilters };
  }

  get canGoBack() {
    return this._historyStack.length > 0;
  }

  setTags(tags) {
    if (Array.isArray(tags)) {
      this._tags = tags;
    }
  }

  setSequence(items, title = '') {
    this._sequence = {
      title: String(title || ''),
      items: Array.isArray(items)
        ? items
            .filter((it) => it && it.pid)
            .map((it) => ({
              pid: String(it.pid),
              name: String(it.name || it.title || it.pid),
              difficulty: Number(it.difficulty ?? 0)
            }))
        : []
    };
  }

  getSequence() {
    return this._sequence;
  }

  _ensurePanel(title) {
    if (!this._panel) {
      this._panel = vscode.window.createWebviewPanel(
        'lg.workspacePanel',
        title,
        getViewColumn(),
        { enableScripts: true, retainContextWhenHidden: true }
      );
      this._panel.onDidDispose(() => {
        this._panel = null;
      });
      this._panel.webview.onDidReceiveMessage(async (msg) => {
        if (!msg || !msg.type) {
          return;
        }
        try {
          await this._onMessage(msg);
        } catch (err) {
          const text = err instanceof Error ? err.message : String(err);
          vscode.window.showErrorMessage(`洛谷操作失败：${text}`);
        }
      });
    } else {
      this._panel.title = title;
      this._panel.reveal(this._panel.viewColumn, true);
    }
  }

  async _onMessage(msg) {
    switch (msg.type) {
      case 'goBack':
        this.goBack();
        return;
      case 'retryLast':
        if (this._handlers.onRetryLast) {
          await this._handlers.onRetryLast();
        }
        return;
      case 'navTab':
        if (msg.tab === 'problemList' && this._handlers.onOpenProblemList) {
          await this._handlers.onOpenProblemList(this._currentFilters);
        } else if (msg.tab === 'trainingList' && this._handlers.onOpenTrainingList) {
          await this._handlers.onOpenTrainingList(this._currentTrainingFilters);
        } else if (msg.tab === 'problem' && this._currentProblem && this._handlers.onOpenProblem) {
          await this._handlers.onOpenProblem(this._currentProblem.pid, this._currentProblem.contestId);
        } else if (msg.tab === 'solution' && this._currentProblem && this._handlers.onOpenSolutions) {
          await this._handlers.onOpenSolutions(this._currentProblem.pid, 1);
        } else if (msg.tab === 'submission' && this._lastSubmission) {
          this.showSubmission(this._lastSubmission.record, this._lastSubmission.ctx);
        }
        return;
      case 'refreshSubmission':
        if (this._handlers.onRefreshSubmission) {
          await this._handlers.onRefreshSubmission();
        }
        return;
      case 'filterByTag':
        if (msg.tagId !== undefined && this._handlers.onOpenProblemList) {
          await this._handlers.onOpenProblemList({
            type: '',
            difficulty: '',
            tag: String(msg.tagId),
            keyword: '',
            page: 1
          });
        }
        return;
      case 'toggleListTags':
        this._showListTags = !this._showListTags;
        if (this._currentView && this._currentView.kind === 'problemList') {
          this._ensurePanel(this._currentView.title);
          this._panel.webview.html = this._renderPage(this._currentView);
        }
        return;
      case 'searchProblemList':
        if (this._handlers.onOpenProblemList) {
          await this._handlers.onOpenProblemList({
            type: String(msg.filters?.type ?? ''),
            difficulty: String(msg.filters?.difficulty ?? ''),
            tag: String(msg.filters?.tag ?? ''),
            keyword: String(msg.filters?.keyword ?? ''),
            page: Math.max(1, Number(msg.filters?.page) || 1)
          });
        }
        return;
      case 'searchTrainingList':
        if (this._handlers.onOpenTrainingList) {
          await this._handlers.onOpenTrainingList({
            type: String(msg.filters?.type || 'official'),
            keyword: String(msg.filters?.keyword ?? ''),
            page: Math.max(1, Number(msg.filters?.page) || 1)
          });
        }
        return;
      case 'openProblem':
        if (msg.pid && this._handlers.onOpenProblem) {
          await this._handlers.onOpenProblem(String(msg.pid), msg.contestId || null);
        }
        return;
      case 'openTraining':
        if (msg.trainingId && this._handlers.onOpenTrainingDetail) {
          await this._handlers.onOpenTrainingDetail(Number(msg.trainingId));
        }
        return;
      case 'openSolutions':
        if (this._handlers.onOpenSolutions) {
          await this._handlers.onOpenSolutions(
            String(msg.pid || this._currentProblem?.pid || ''),
            Math.max(1, Number(msg.page) || 1)
          );
        }
        return;
      case 'createCode':
        if (this._currentProblem && this._handlers.onCreateCode) {
          await this._handlers.onCreateCode(this._currentProblem);
        }
        return;
      case 'localTest':
        if (this._currentProblem && this._handlers.onLocalTest) {
          await this._handlers.onLocalTest(this._currentProblem);
        }
        return;
      case 'submitCode':
        if (this._currentProblem && this._handlers.onSubmitCode) {
          await this._handlers.onSubmitCode(this._currentProblem);
        }
        return;
      case 'prevProblem':
        if (this._handlers.onStepProblem) {
          await this._handlers.onStepProblem(-1);
        }
        return;
      case 'nextProblem':
        if (this._handlers.onStepProblem) {
          await this._handlers.onStepProblem(1);
        }
        return;
      case 'switchProblem':
        if (this._handlers.onSwitchProblem) {
          await this._handlers.onSwitchProblem();
        }
        return;
      case 'copyText':
        await vscode.env.clipboard.writeText(String(msg.text || ''));
        vscode.window.showInformationMessage('已复制到剪贴板。');
        return;
      case 'openExternal': {
        const targetUrl = String(msg.url || this._currentView?.url || BASE_URL);
        if (/^https?:\/\//i.test(targetUrl)) {
          await vscode.env.openExternal(vscode.Uri.parse(targetUrl));
        }
        return;
      }
      default:
        return;
    }
  }

  _navigate(nextView, { replace = false } = {}) {
    if (!replace && this._currentView) {
      const sameKey = `${this._currentView.kind}:${this._currentView.key || ''}`;
      const nextKey = `${nextView.kind}:${nextView.key || ''}`;
      if (sameKey !== nextKey) {
        this._historyStack.push(this._currentView);
        if (this._historyStack.length > MAX_STACK) {
          this._historyStack.shift();
        }
      }
    }
    this._currentView = nextView;
    this._displayKind = nextView.kind;
    this._ensurePanel(nextView.title);
    this._panel.webview.html = this._renderPage(nextView);
  }

  showLoading(message = '正在加载...') {
    const title = this._currentView ? this._currentView.title : '洛谷 (Luogu)';
    this._displayKind = 'loading';
    this._ensurePanel(title);
    this._panel.webview.html = this._renderPage({
      kind: 'loading',
      title,
      url: this._currentView?.url || BASE_URL,
      payload: { message }
    });
  }

  showError(message = '加载失败', { canRetry = true } = {}) {
    const title = this._currentView ? this._currentView.title : '洛谷 (Luogu)';
    this._displayKind = 'error';
    this._ensurePanel(title);
    this._panel.webview.html = this._renderPage({
      kind: 'error',
      title,
      url: this._currentView?.url || BASE_URL,
      payload: { message, canRetry }
    });
  }

  goBack() {
    // If currently showing a transient loading/error overlay, restore the last real view first
    if ((this._displayKind === 'loading' || this._displayKind === 'error') && this._currentView) {
      this._displayKind = this._currentView.kind;
      this._ensurePanel(this._currentView.title);
      this._panel.webview.html = this._renderPage(this._currentView);
      return true;
    }
    if (this._historyStack.length === 0) {
      return false;
    }
    const prev = this._historyStack.pop();
    if (prev.kind === 'problem' && prev.payload) {
      this._currentProblem = prev.payload;
    }
    this._currentView = prev;
    this._displayKind = prev.kind;
    this._ensurePanel(prev.title);
    this._panel.webview.html = this._renderPage(prev);
    return true;
  }

  showProblemList(listData, filters = {}, { replace = false } = {}) {
    this._currentFilters = {
      type: String(filters.type ?? ''),
      difficulty: String(filters.difficulty ?? ''),
      tag: String(filters.tag ?? ''),
      keyword: String(filters.keyword ?? ''),
      page: Math.max(1, Number(listData.page || filters.page) || 1)
    };
    this.setSequence(listData.result, `题库第 ${this._currentFilters.page} 页`);
    const url = `${BASE_URL}/problem/list?page=${this._currentFilters.page}${this._currentFilters.type ? `&type=${encodeURIComponent(this._currentFilters.type)}` : ''}`;
    this._navigate(
      {
        kind: 'problemList',
        key: JSON.stringify(this._currentFilters),
        title: `洛谷题库 (第 ${this._currentFilters.page} 页)`,
        url,
        payload: { listData, filters: { ...this._currentFilters } }
      },
      { replace }
    );
  }

  showTrainingList(listData, filters = {}, { replace = false } = {}) {
    if (Array.isArray(listData.categories) && listData.categories.length > 0) {
      this._trainingCategories = listData.categories;
    }
    const resolvedType = String(listData.type || filters.type || 'official');
    this._currentTrainingFilters = {
      type: resolvedType,
      keyword: String(filters.keyword ?? ''),
      page: Math.max(1, Number(listData.page || filters.page) || 1)
    };
    this._navigate(
      {
        kind: 'trainingList',
        key: JSON.stringify(this._currentTrainingFilters),
        title: '洛谷题单广场',
        url: `${BASE_URL}/training/list?type=${encodeURIComponent(this._currentTrainingFilters.type)}&page=${this._currentTrainingFilters.page}`,
        payload: { listData, filters: { ...this._currentTrainingFilters } }
      },
      { replace }
    );
  }

  showTrainingDetail(training, { replace = false } = {}) {
    this.setSequence(training.problems, `题单：${training.name}`);
    this._navigate(
      {
        kind: 'trainingDetail',
        key: String(training.id),
        title: `题单 ${training.name}`,
        url: training.url,
        payload: training
      },
      { replace }
    );
  }

  showProblem(problem, { replace = false } = {}) {
    this._currentProblem = problem;
    this._navigate(
      {
        kind: 'problem',
        key: `${problem.pid}:${problem.contestId || ''}`,
        title: `${problem.pid} ${problem.title}`,
        url: problem.url,
        payload: problem
      },
      { replace }
    );
  }

  showSolutions(solutionData, { replace = false } = {}) {
    this._navigate(
      {
        kind: 'solution',
        key: `${solutionData.pid}:${solutionData.page}`,
        title: `${solutionData.pid} 题解`,
        url: `${BASE_URL}/problem/solution/${encodeURIComponent(solutionData.pid)}?page=${solutionData.page}`,
        payload: solutionData
      },
      { replace }
    );
  }

  showSubmission(record, ctx = {}, { replace = false } = {}) {
    const rid = ctx.rid || record?.id || '';
    const mergedCtx = { ...ctx, rid };
    this._lastSubmission = { record, ctx: mergedCtx };
    const title = rid ? `洛谷评测 #${rid}` : '洛谷评测结果';
    const url = rid ? `${BASE_URL}/record/${rid}` : BASE_URL;
    this._navigate(
      {
        kind: 'submission',
        key: String(rid || 'latest'),
        title,
        url,
        payload: { record, ctx: mergedCtx }
      },
      { replace }
    );
  }

  _buildNavBar(kind) {
    const backDisabled =
      this._historyStack.length === 0 && !(kind === 'loading' || kind === 'error')
        ? 'disabled'
        : '';
    const hasProblem = Boolean(this._currentProblem);
    const hasSubmission = Boolean(this._lastSubmission);
    return `
      <nav class="top-nav">
        <button class="nav-btn" data-action="goBack" ${backDisabled} title="返回上一页 (Alt+L Backspace)">← 返回</button>
        <div class="nav-tabs">
          <button class="nav-tab ${kind === 'problemList' ? 'active' : ''}" data-nav="problemList">题库</button>
          <button class="nav-tab ${kind === 'trainingList' || kind === 'trainingDetail' ? 'active' : ''}" data-nav="trainingList">题单</button>
          <button class="nav-tab ${kind === 'problem' ? 'active' : ''}" data-nav="problem" ${hasProblem ? '' : 'disabled'}>题目</button>
          <button class="nav-tab ${kind === 'solution' ? 'active' : ''}" data-nav="solution" ${hasProblem ? '' : 'disabled'}>题解</button>
          <button class="nav-tab ${kind === 'submission' ? 'active' : ''}" data-nav="submission" ${hasSubmission ? '' : 'disabled'}>评测</button>
        </div>
        <button class="nav-btn" data-action="openExternal" title="在浏览器中打开 (Alt+L W)">网页</button>
      </nav>
    `;
  }

  _renderProblemListBody({ listData, filters }) {
    const total = Number(listData.count || 0);
    const perPage = Number(listData.perPage || 50);
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const page = filters.page;

    const typeOpts = PROBLEM_TYPES.map(
      (t) => `<option value="${escapeHtml(t.id)}" ${filters.type === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`
    ).join('');
    const diffOpts =
      `<option value="" ${filters.difficulty === '' ? 'selected' : ''}>全部难度</option>` +
      DIFFICULTIES.map(
        (d) => `<option value="${d.id}" ${String(filters.difficulty) === String(d.id) ? 'selected' : ''}>${escapeHtml(d.name)}</option>`
      ).join('');
    const tagOpts =
      `<option value="" ${filters.tag === '' ? 'selected' : ''}>全部标签</option>` +
      this._tags
        .slice(0, 300)
        .map(
          (t) => `<option value="${t.id}" ${String(filters.tag) === String(t.id) ? 'selected' : ''}>${escapeHtml(t.name)}</option>`
        )
        .join('');

    const tagMap = new Map(this._tags.map((t) => [Number(t.id), t]));
    const renderTagPills = (tagIds) =>
      (tagIds || [])
        .map((id) => {
          const info = tagMap.get(Number(id));
          const name = info ? info.name : `#${id}`;
          const color = getTagTypeColor(info?.type);
          return `<span class="tag-pill" style="background:${color};" data-filter-tag="${escapeHtml(id)}" title="点击按标签筛选题库">${escapeHtml(name)}</span>`;
        })
        .join('');

    const rows = (listData.result || [])
      .map((item) => {
        const diff = getDifficultyInfo(item.difficulty);
        const rate = formatAcRate(item.totalAccepted, item.totalSubmit);
        const rowTags =
          this._showListTags && Array.isArray(item.tags) && item.tags.length
            ? `<div class="row-tags">${renderTagPills(item.tags)}</div>`
            : '';
        return `
          <tr class="clickable-row" data-open-pid="${escapeHtml(item.pid)}">
            <td class="pid-cell">${escapeHtml(item.pid)}</td>
            <td class="title-cell">
              <div>${escapeHtml(item.name || item.title || item.pid)}</div>
              ${rowTags}
            </td>
            <td class="nowrap-cell"><span class="diff-pill" style="background:${diff.color};color:${diff.textColor};">${escapeHtml(diff.name)}</span></td>
            <td class="rate-cell">${rate}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <section class="filter-bar">
        <select id="pl-type">${typeOpts}</select>
        <select id="pl-diff">${diffOpts}</select>
        <select id="pl-tag">${tagOpts}</select>
        <input id="pl-keyword" type="text" placeholder="搜索题号或关键词..." value="${escapeHtml(filters.keyword)}">
        <button class="primary" id="pl-search">筛选</button>
        <button id="pl-reset">重置</button>
        <button data-action="toggleListTags">${this._showListTags ? '隐藏标签' : '显示标签'}</button>
      </section>
      <div class="list-meta">共 <strong>${total}</strong> 题 · 第 <strong>${page}</strong> / ${totalPages} 页（点击行原地打开）</div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>题号</th><th>题目名称</th><th>难度</th><th>通过率</th></tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="4" class="empty">没有符合条件的题目</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button id="pl-prev" ${page <= 1 ? 'disabled' : ''}>上一页</button>
        <span>${page} / ${totalPages}</span>
        <button id="pl-next" ${page >= totalPages ? 'disabled' : ''}>下一页</button>
      </div>
    `;
  }

  _renderTrainingListBody({ listData, filters }) {
    const total = Number(listData.count || 0);
    const perPage = Number(listData.perPage || 20);
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const page = filters.page;
    const acCounts =
      listData.acCounts && !Array.isArray(listData.acCounts) && typeof listData.acCounts === 'object'
        ? listData.acCounts
        : {};
    const hasAcCounts = Object.keys(acCounts).length > 0;

    const categoryItems = this._trainingCategories.length
      ? [...this._trainingCategories, { key: 'select', name: '用户分享' }]
      : [
          { key: 'official', name: '官方精选' },
          { key: 'select', name: '用户分享' }
        ];
    const typeOpts = categoryItems
      .map(
        (c) =>
          `<option value="${escapeHtml(c.key)}" ${filters.type === c.key ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
      )
      .join('');

    const rows = (listData.result || [])
      .map((t) => {
        const count = Number(t.problemCount ?? 0);
        let progressCell = `${count} 题`;
        if (hasAcCounts) {
          const ac = Math.max(0, Number(acCounts[t.id] ?? 0));
          const pct = count > 0 ? Math.min(100, Math.round((ac / count) * 100)) : 0;
          progressCell = `
            <div class="progress-wrap">
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
              <span class="progress-text">${ac} / ${count}</span>
            </div>
          `;
        }
        return `
          <tr class="clickable-row" data-open-training="${escapeHtml(t.id)}">
            <td class="pid-cell">${escapeHtml(t.id)}</td>
            <td class="title-cell">${escapeHtml(t.name || t.title)}</td>
            <td class="progress-cell">${progressCell}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <section class="filter-bar">
        <select id="tl-type">${typeOpts}</select>
        <input id="tl-keyword" type="text" placeholder="搜索题单名称或关键词..." value="${escapeHtml(filters.keyword)}">
        <button class="primary" id="tl-search">搜索</button>
      </section>
      <div class="list-meta">共 <strong>${total}</strong> 个题单 · 第 <strong>${page}</strong> / ${totalPages} 页（点击行原地打开）</div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>编号</th><th>名称</th><th>${hasAcCounts ? '完成度' : '题数'}</th></tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="3" class="empty">没有找到相关题单</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button id="tl-prev" ${page <= 1 ? 'disabled' : ''}>上一页</button>
        <span>${page} / ${totalPages}</span>
        <button id="tl-next" ${page >= totalPages ? 'disabled' : ''}>下一页</button>
      </div>
    `;
  }

  _renderTrainingDetailBody(t) {
    const rows = (t.problems || [])
      .map((item) => {
        const diff = getDifficultyInfo(item.difficulty);
        const rate = formatAcRate(item.totalAccepted, item.totalSubmit);
        return `
          <tr class="clickable-row" data-open-pid="${escapeHtml(item.pid)}">
            <td class="pid-cell">${escapeHtml(item.pid)}</td>
            <td class="title-cell">${escapeHtml(item.name)}</td>
            <td class="nowrap-cell"><span class="diff-pill" style="background:${diff.color};color:${diff.textColor};">${escapeHtml(diff.name)}</span></td>
            <td class="rate-cell">${rate}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <div class="header">
        <h1>${escapeHtml(t.name)}</h1>
        <div class="chips">
          <span class="chip">编号: #${escapeHtml(t.id)}</span>
          ${t.providerName ? `<span class="chip">提供者: ${escapeHtml(t.providerName)}</span>` : ''}
          <span class="chip">题数: ${escapeHtml(t.problemCount)}</span>
          <span class="chip">收藏: ${formatCount(t.markCount)}</span>
        </div>
      </div>
      ${t.description ? `<article class="content">${renderMarkdown(t.description)}</article>` : ''}
      <h2>题目列表</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>题号</th><th>题目名称</th><th>难度</th><th>通过率</th></tr>
          </thead>
          <tbody>
            ${rows || '<tr><td colspan="4" class="empty">题单内暂无题目</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }

  _renderProblemBody(p) {
    const diff = getDifficultyInfo(p.difficulty);
    const showTagsOpen = vscode.workspace.getConfiguration('lg').get('showProblemTags', false);
    const tagMap = new Map(this._tags.map((t) => [Number(t.id), t]));
    const tagChips = (p.tags || [])
      .map((id) => {
        const info = tagMap.get(Number(id));
        const name = info ? info.name : `#${id}`;
        const color = getTagTypeColor(info?.type);
        return `<span class="tag-pill" style="background:${color};" data-filter-tag="${escapeHtml(id)}" title="点击按「${escapeHtml(name)}」筛选题库">${escapeHtml(name)}</span>`;
      })
      .join('');

    const tagsHtml = tagChips
      ? `<details class="tags-box" ${showTagsOpen ? 'open' : ''}>
          <summary>算法与题目标签（${(p.tags || []).length}）</summary>
          <div class="chips">${tagChips}</div>
        </details>`
      : '';

    const typeLabel = PROBLEM_TYPES.find((t) => t.id === p.type)?.name || '';
    const metaChips = [
      typeLabel ? `<span class="chip">题库: ${escapeHtml(typeLabel)}</span>` : '',
      p.timeLimit ? `<span class="chip">时间限制: ${escapeHtml(p.timeLimit)}</span>` : '',
      p.memoryLimit ? `<span class="chip">内存限制: ${escapeHtml(p.memoryLimit)}</span>` : '',
      p.totalSubmit
        ? `<span class="chip">通过 / 提交: ${formatCount(p.totalAccepted)} / ${formatCount(p.totalSubmit)} (${formatAcRate(p.totalAccepted, p.totalSubmit)})</span>`
        : ''
    ]
      .filter(Boolean)
      .join('');

    const section = (title, md) =>
      md && String(md).trim()
        ? `<section><h2>${title}</h2><article class="content">${renderMarkdown(md)}</article></section>`
        : '';

    const samplesHtml = p.samples.length
      ? `<section class="samples">
          <h2>样例快捷复制</h2>
          ${p.samples
            .map(
              (s, idx) => `
            <div class="sample-card">
              <div class="sample-col">
                <div class="sample-head">
                  <span>输入样例 ${idx + 1}</span>
                  <button class="copy-btn" data-copy-id="in-${idx}">复制</button>
                </div>
                <pre id="in-${idx}">${escapeHtml(s.input)}</pre>
              </div>
              <div class="sample-col">
                <div class="sample-head">
                  <span>输出样例 ${idx + 1}</span>
                  <button class="copy-btn" data-copy-id="out-${idx}">复制</button>
                </div>
                <pre id="out-${idx}">${escapeHtml(s.output)}</pre>
              </div>
            </div>`
            )
            .join('')}
        </section>`
      : '';

    const attachHtml = p.attachments.length
      ? `<section>
          <h2>附件下载</h2>
          <ul>
            ${p.attachments
              .map(
                (a) =>
                  `<li><a href="${escapeHtml(a.url)}">${escapeHtml(a.name)}</a>${a.size ? ` (${Math.round(a.size / 1024)} KB)` : ''}</li>`
              )
              .join('')}
          </ul>
        </section>`
      : '';

    return `
      <div class="header">
        <div class="header-main">
          <div class="header-left">
            <div class="title-row">
              <h1>${escapeHtml(p.pid)} ${escapeHtml(p.title)}</h1>
              <span class="badge" style="background:${diff.color};color:${diff.textColor};">${escapeHtml(diff.name)}</span>
            </div>
            ${metaChips ? `<div class="chips">${metaChips}</div>` : ''}
          </div>
          ${tagsHtml}
        </div>
      </div>
      <div class="toolbar">
        <button class="primary" data-action="createCode" title="Alt+L C">开始做题</button>
        <button data-action="localTest" title="Alt+L T">本地测试样例</button>
        <button class="primary" data-action="submitCode" title="Alt+L Enter">提交代码</button>
        <button data-action="switchProblem" title="Alt+L S">切换题目</button>
        <button data-action="openSolutions" title="Alt+L X">查看题解</button>
        <button data-action="openExternal" title="Alt+L W">网页打开</button>
      </div>
      ${section('题目背景', p.background)}
      ${section('题目描述', p.description)}
      ${section('输入格式', p.inputFormat)}
      ${section('输出格式', p.outputFormat)}
      ${section('说明 / 提示', p.hint)}
      ${attachHtml}
      ${samplesHtml}
    `;
  }

  _renderSolutionsBody(data) {
    const total = Number(data.count || 0);
    const perPage = Number(data.perPage || 10);
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const page = Number(data.page || 1);

    const cards = (data.result || [])
      .map((s) => {
        const author = s.author?.name || '匿名';
        const thumb = Number(s.thumbUp ?? 0);
        const content = String(s.content || '');
        const postTime = s.postTime ? new Date(s.postTime * 1000).toLocaleDateString('zh-CN') : '';
        return `
          <div class="solution-card">
            <div class="solution-head">
              <strong>${escapeHtml(author)}</strong>
              <span class="chip">👍 ${thumb}</span>
              ${postTime ? `<span class="chip">${escapeHtml(postTime)}</span>` : ''}
            </div>
            <article class="content">${renderMarkdown(content)}</article>
          </div>
        `;
      })
      .join('');

    return `
      <div class="header">
        <h1>${escapeHtml(data.pid)} 题解</h1>
        <div class="chips">
          <span class="chip">共 ${total} 篇题解</span>
          <span class="chip">第 ${page} / ${totalPages} 页</span>
        </div>
      </div>
      <div class="toolbar">
        <button data-open-pid="${escapeHtml(data.pid)}">← 返回题目 ${escapeHtml(data.pid)}</button>
      </div>
      ${cards || '<p class="empty">暂无可显示的题解。</p>'}
      <div class="pager">
        <button data-sol-pid="${escapeHtml(data.pid)}" data-sol-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
        <span>${page} / ${totalPages}</span>
        <button data-sol-pid="${escapeHtml(data.pid)}" data-sol-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>下一页</button>
      </div>
    `;
  }

  _renderSubmissionBody({ record, ctx = {} }) {
    const r = record || {};
    const statusInfo = getRecordStatusInfo(r.status ?? 0);
    const score = r.score !== undefined && r.score !== null ? r.score : '-';
    const time = r.time !== undefined && r.time !== null ? `${r.time} ms` : '-';
    const memory = r.memory !== undefined && r.memory !== null ? formatMemoryKb(r.memory) : '-';
    const langLabel = ctx.language || (r.language !== undefined ? `lang=${r.language}` : '-');
    const isPending = !isTerminalRecordStatus(r.status ?? 0);
    const { subtasks, compileResult } = extractRecordSubtasks(r);

    const noticeHtml =
      ctx.timedOut && isPending
        ? '<div class="notice">评测排队较久，已暂停自动轮询，请点击「刷新结果」获取最新状态。</div>'
        : '';

    const compileHtml =
      compileResult && compileResult.message
        ? `<section><h2>编译信息</h2><pre>${escapeHtml(compileResult.message)}</pre></section>`
        : '';

    const subtasksHtml = subtasks.length
      ? subtasks
          .map((st) => {
            const stInfo = getRecordStatusInfo(st.status);
            const caseRows = st.testcases
              .map((tc) => {
                const tcInfo = getRecordStatusInfo(tc.status);
                return `<tr>
                  <td class="nowrap-cell">#${escapeHtml(tc.id)}</td>
                  <td class="nowrap-cell" style="color:${tcInfo.color};font-weight:600;">${escapeHtml(tcInfo.code)} (${escapeHtml(tcInfo.label)})</td>
                  <td class="nowrap-cell">${escapeHtml(tc.score)}</td>
                  <td class="nowrap-cell">${escapeHtml(tc.time)}</td>
                  <td class="nowrap-cell">${escapeHtml(tc.memory)}</td>
                  <td class="title-cell">${escapeHtml(tc.description)}</td>
                </tr>`;
              })
              .join('');
            return `
              <section>
                <h3>Subtask #${escapeHtml(st.id)} · <span style="color:${stInfo.color};">${escapeHtml(stInfo.code)}</span> · 得分: ${escapeHtml(st.score)}</h3>
                <div class="table-wrap">
                  <table class="data-table">
                    <thead><tr><th>测试点</th><th>状态</th><th>得分</th><th>耗时</th><th>内存</th><th>说明</th></tr></thead>
                    <tbody>${caseRows}</tbody>
                  </table>
                </div>
              </section>
            `;
          })
          .join('')
      : '';

    return `
      <div class="header">
        <h1>${escapeHtml(ctx.title || `评测 #${ctx.rid || ''}`)}</h1>
        <div class="chips">
          <span class="diff-pill" style="background:${statusInfo.color};">${escapeHtml(statusInfo.code)} · ${escapeHtml(statusInfo.label)}</span>
          <span class="chip">得分: ${escapeHtml(score)}</span>
          <span class="chip">耗时: ${escapeHtml(time)}</span>
          <span class="chip">内存: ${escapeHtml(memory)}</span>
          <span class="chip">语言: ${escapeHtml(langLabel)}</span>
          <span class="chip">记录: #${escapeHtml(ctx.rid || '-')}</span>
        </div>
      </div>
      <div class="toolbar">
        <button class="primary" data-action="refreshSubmission">刷新结果</button>
        ${ctx.pid ? `<button data-open-pid="${escapeHtml(ctx.pid)}">← 返回题目 ${escapeHtml(ctx.pid)}</button>` : ''}
      </div>
      ${noticeHtml}
      ${compileHtml}
      ${subtasksHtml}
    `;
  }

  _renderPage(view) {
    let body = '';
    if (view.kind === 'loading') {
      body = `
        <div class="state-box">
          <div class="spinner"></div>
          <div>${escapeHtml(view.payload.message || '正在加载...')}</div>
        </div>
      `;
    } else if (view.kind === 'error') {
      body = `
        <div class="state-box error-box">
          <div class="error-title">加载失败</div>
          <div class="error-msg">${escapeHtml(view.payload.message || '未知错误')}</div>
          <div class="toolbar" style="justify-content:center;margin-top:12px;">
            ${view.payload.canRetry ? '<button class="primary" data-action="retryLast">重试</button>' : ''}
            <button data-action="goBack">← 返回上一页</button>
          </div>
        </div>
      `;
    } else if (view.kind === 'problemList') {
      body = this._renderProblemListBody(view.payload);
    } else if (view.kind === 'trainingList') {
      body = this._renderTrainingListBody(view.payload);
    } else if (view.kind === 'trainingDetail') {
      body = this._renderTrainingDetailBody(view.payload);
    } else if (view.kind === 'problem') {
      body = this._renderProblemBody(view.payload);
    } else if (view.kind === 'solution') {
      body = this._renderSolutionsBody(view.payload);
    } else if (view.kind === 'submission') {
      body = this._renderSubmissionBody(view.payload);
    }

    const nonce = crypto.randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; script-src 'nonce-${nonce}' https://cdn.jsdelivr.net;">
  <title>${escapeHtml(view.title)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css">
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js"></script>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body { max-width: 100%; overflow-x: hidden; }
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 0 14px 36px;
      margin: 0;
      line-height: 1.6;
    }
    .top-nav {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 0;
      margin-bottom: 10px;
      background: var(--vscode-editor-background);
      border-bottom: 1px solid var(--vscode-panel-border);
      flex-wrap: wrap;
    }
    .nav-tabs { display: flex; gap: 4px; flex: 1; flex-wrap: wrap; }
    .nav-btn, .nav-tab {
      cursor: pointer;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px;
      padding: 3px 9px;
      font-size: 0.84em;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      white-space: nowrap;
    }
    .nav-tab.active {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border-color: transparent;
    }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .state-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 220px;
      gap: 12px;
      color: var(--vscode-descriptionForeground);
      text-align: center;
      padding: 24px 12px;
    }
    .error-box {
      border: 1px solid var(--vscode-panel-border);
      border-left: 3px solid #e74c3c;
      border-radius: 6px;
      background: var(--vscode-textCodeBlock-background);
      margin-top: 24px;
      min-height: auto;
    }
    .error-title { font-weight: 700; color: var(--vscode-errorForeground, #e74c3c); font-size: 1.05em; }
    .error-msg { color: var(--vscode-foreground); word-break: break-word; max-width: 100%; }
    .spinner {
      width: 24px;
      height: 24px;
      border: 2.5px solid var(--vscode-panel-border);
      border-top-color: var(--vscode-textLink-foreground);
      border-radius: 50%;
      animation: lg-spin 0.8s linear infinite;
    }
    @keyframes lg-spin { to { transform: rotate(360deg); } }
    .header { border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 12px; margin-bottom: 14px; }
    .header-main { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; flex-wrap: wrap; }
    .header-left { flex: 1 1 260px; min-width: 0; }
    .title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    h1 { font-size: 1.45em; margin: 0; word-break: break-word; }
    .badge { font-size: 0.78em; padding: 2px 8px; border-radius: 999px; color: #fff; font-weight: 600; white-space: nowrap; }
    h2 { font-size: 1.1em; margin-top: 18px; border-left: 3px solid var(--vscode-textLink-foreground); padding-left: 8px; }
    h3 { font-size: 1em; margin-top: 16px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: center; }
    .chip { font-size: 0.82em; padding: 2px 8px; border-radius: 4px; background: var(--vscode-textCodeBlock-background); color: var(--vscode-descriptionForeground); }
    .diff-pill { font-size: 0.78em; padding: 2px 8px; border-radius: 4px; color: #fff; font-weight: 600; display: inline-block; white-space: nowrap; }
    .tag-pill { font-size: 0.88em; padding: 3px 10px; border-radius: 4px; color: #fff; font-weight: 500; display: inline-block; white-space: nowrap; cursor: pointer; }
    .tag-pill:hover { opacity: 0.85; }
    .row-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
    .row-tags .tag-pill { font-size: 0.78em; padding: 1px 7px; }
    .tags-box { margin-top: 2px; font-size: 0.95em; color: var(--vscode-descriptionForeground); text-align: right; max-width: 100%; }
    .tags-box summary { cursor: pointer; font-weight: 500; user-select: none; }
    .tags-box .chips { justify-content: flex-end; margin-top: 8px; gap: 6px; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 16px; }
    button {
      cursor: pointer;
      border: 1px solid var(--vscode-button-border, transparent);
      border-radius: 4px;
      padding: 5px 11px;
      font-size: 0.86em;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    button:hover:not(:disabled) { opacity: 0.9; }
    .filter-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; align-items: center; }
    .filter-bar select, .filter-bar input {
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
      border-radius: 4px;
      padding: 5px 8px;
      font-size: 0.86em;
      max-width: 100%;
    }
    .filter-bar input { flex: 1 1 140px; min-width: 0; }
    .list-meta { font-size: 0.84em; color: var(--vscode-descriptionForeground); margin-bottom: 8px; }
    .table-wrap { width: 100%; overflow-x: auto; }
    .data-table { width: 100%; border-collapse: collapse; margin: 4px 0 12px; }
    .data-table th, .data-table td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--vscode-panel-border); vertical-align: middle; }
    .data-table th { white-space: nowrap; }
    .clickable-row { cursor: pointer; }
    .clickable-row:hover { background: var(--vscode-list-hoverBackground); }
    .pid-cell { font-family: var(--vscode-editor-font-family); font-weight: 600; white-space: nowrap; width: 1%; }
    .title-cell { word-break: break-word; overflow-wrap: anywhere; }
    .nowrap-cell { white-space: nowrap; width: 1%; }
    .rate-cell { white-space: nowrap; color: var(--vscode-descriptionForeground); width: 1%; text-align: right; }
    .progress-cell { white-space: nowrap; width: 1%; text-align: right; }
    .progress-wrap { display: inline-flex; align-items: center; gap: 8px; justify-content: flex-end; }
    .progress-track { width: 56px; height: 6px; border-radius: 999px; background: var(--vscode-panel-border); overflow: hidden; flex-shrink: 0; }
    .progress-fill { height: 100%; background: var(--vscode-textLink-foreground, #3794ff); border-radius: 999px; }
    .progress-text { white-space: nowrap; flex-shrink: 0; font-size: 0.84em; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; }
    .notice { margin: 10px 0; padding: 8px 12px; border-radius: 6px; border-left: 3px solid #f39c11; background: var(--vscode-textCodeBlock-background); font-size: 0.9em; }
    .pager { display: flex; gap: 12px; align-items: center; justify-content: center; margin-top: 14px; }
    .empty { text-align: center; color: var(--vscode-descriptionForeground); padding: 18px; }
    pre {
      background: var(--vscode-textCodeBlock-background);
      border: 1px solid var(--vscode-panel-border);
      padding: 10px 12px;
      border-radius: 6px;
      overflow-x: auto;
      font-family: var(--vscode-editor-font-family);
      font-size: var(--vscode-editor-font-size, 13px);
      line-height: 1.5;
    }
    code { font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); padding: 1px 4px; border-radius: 3px; }
    pre code { padding: 0; background: transparent; }
    blockquote { margin: 8px 0; padding: 6px 12px; border-left: 3px solid var(--vscode-textLink-foreground); background: var(--vscode-textCodeBlock-background); }
    .sample-card { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; }
    @media (max-width: 680px) { .sample-card { grid-template-columns: 1fr; } }
    .sample-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; font-size: 0.86em; color: var(--vscode-descriptionForeground); }
    .copy-btn { padding: 2px 8px; font-size: 0.8em; }
    .solution-card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 12px 14px; margin-bottom: 14px; }
    .solution-head { display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 6px; margin-bottom: 8px; flex-wrap: wrap; }
    .math-display { text-align: center; margin: 10px 0; overflow-x: auto; }
    .tok-com { color: #6A9955; font-style: italic; }
    .tok-pre { color: #C586C0; }
    .tok-str { color: #CE9178; }
    .tok-num { color: #B5CEA8; }
    .tok-ctrl { color: #C586C0; }
    .tok-type { color: #569CD6; }
    .tok-fn { color: #DCDCAA; }
    body.vscode-light .tok-com { color: #008000; }
    body.vscode-light .tok-pre { color: #AF00DB; }
    body.vscode-light .tok-str { color: #A31515; }
    body.vscode-light .tok-num { color: #098658; }
    body.vscode-light .tok-ctrl { color: #AF00DB; }
    body.vscode-light .tok-type { color: #0000FF; }
    body.vscode-light .tok-fn { color: #795E26; }
    a { color: var(--vscode-textLink-foreground); }
    img { max-width: 100%; height: auto; border-radius: 6px; background: #fff; padding: 2px; }
    .content table { border-collapse: collapse; margin: 10px 0; max-width: 100%; display: block; overflow-x: auto; }
    .content th, .content td { border: 1px solid var(--vscode-panel-border); padding: 6px 10px; }
  </style>
</head>
<body>
  ${this._buildNavBar(view.kind)}
  ${body}
  <script nonce="${nonce}">
    window.addEventListener('DOMContentLoaded', () => {
      try {
        if (typeof renderMathInElement === 'function') {
          renderMathInElement(document.body, {
            delimiters: [
              {left:'\\\\[',right:'\\\\]',display:true},
              {left:'$$',right:'$$',display:false},
              {left:'$',right:'$',display:false},
              {left:'\\\\(',right:'\\\\)',display:false}
            ],
            throwOnError: false
          });
        }
      } catch (e) {}
    });

    const vscode = acquireVsCodeApi();

    document.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vscode.postMessage({ type: btn.getAttribute('data-action') });
      });
    });

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vscode.postMessage({ type: 'navTab', tab: btn.getAttribute('data-nav') });
      });
    });

    document.querySelectorAll('[data-filter-tag]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        vscode.postMessage({ type: 'filterByTag', tagId: el.getAttribute('data-filter-tag') });
      });
    });

    document.querySelectorAll('[data-open-pid]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        vscode.postMessage({ type: 'openProblem', pid: el.getAttribute('data-open-pid') });
      });
    });

    document.querySelectorAll('[data-open-training]').forEach((el) => {
      el.addEventListener('click', () => {
        vscode.postMessage({ type: 'openTraining', trainingId: Number(el.getAttribute('data-open-training')) });
      });
    });

    document.querySelectorAll('[data-sol-pid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vscode.postMessage({
          type: 'openSolutions',
          pid: btn.getAttribute('data-sol-pid'),
          page: Number(btn.getAttribute('data-sol-page'))
        });
      });
    });

    document.querySelectorAll('[data-copy-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = document.getElementById(btn.getAttribute('data-copy-id'));
        if (el) {
          vscode.postMessage({ type: 'copyText', text: el.textContent || '' });
        }
      });
    });

    const plSearch = (page) => {
      vscode.postMessage({
        type: 'searchProblemList',
        filters: {
          type: document.getElementById('pl-type')?.value || '',
          difficulty: document.getElementById('pl-diff')?.value || '',
          tag: document.getElementById('pl-tag')?.value || '',
          keyword: document.getElementById('pl-keyword')?.value || '',
          page
        }
      });
    };
    document.getElementById('pl-search')?.addEventListener('click', () => plSearch(1));
    document.getElementById('pl-reset')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'searchProblemList', filters: { type: '', difficulty: '', tag: '', keyword: '', page: 1 } });
    });
    document.getElementById('pl-keyword')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') plSearch(1);
    });
    document.getElementById('pl-prev')?.addEventListener('click', () => plSearch(${(view.payload?.filters?.page || 1) - 1}));
    document.getElementById('pl-next')?.addEventListener('click', () => plSearch(${(view.payload?.filters?.page || 1) + 1}));

    const tlSearch = (page) => {
      vscode.postMessage({
        type: 'searchTrainingList',
        filters: {
          type: document.getElementById('tl-type')?.value || 'official',
          keyword: document.getElementById('tl-keyword')?.value || '',
          page
        }
      });
    };
    document.getElementById('tl-search')?.addEventListener('click', () => tlSearch(1));
    document.getElementById('tl-type')?.addEventListener('change', () => tlSearch(1));
    document.getElementById('tl-keyword')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') tlSearch(1);
    });
    document.getElementById('tl-prev')?.addEventListener('click', () => tlSearch(${(view.payload?.filters?.page || 1) - 1}));
    document.getElementById('tl-next')?.addEventListener('click', () => tlSearch(${(view.payload?.filters?.page || 1) + 1}));
  </script>
</body>
</html>`;
  }
}

module.exports = { WorkspaceWebview };
