'use strict';

const crypto = require('crypto');
const vscode = require('vscode');
const {
  BASE_URL,
  DIFFICULTIES,
  PROBLEM_TYPES,
  getDifficultyInfo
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
    this._currentView = null; // { kind, title, url, payload }
    this._historyStack = [];
    this._currentProblem = null;
    this._currentFilters = { type: '', difficulty: '', tag: '', keyword: '', page: 1 };
    this._currentTrainingFilters = { type: 'official', keyword: '', page: 1 };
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
      case 'navTab':
        if (msg.tab === 'problemList' && this._handlers.onOpenProblemList) {
          await this._handlers.onOpenProblemList(this._currentFilters);
        } else if (msg.tab === 'trainingList' && this._handlers.onOpenTrainingList) {
          await this._handlers.onOpenTrainingList(this._currentTrainingFilters);
        } else if (msg.tab === 'problem' && this._currentProblem && this._handlers.onOpenProblem) {
          await this._handlers.onOpenProblem(this._currentProblem.pid, this._currentProblem.contestId, { skipPush: false });
        } else if (msg.tab === 'solution' && this._currentProblem && this._handlers.onOpenSolutions) {
          await this._handlers.onOpenSolutions(this._currentProblem.pid, 1);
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
    this._ensurePanel(nextView.title);
    this._panel.webview.html = this._renderPage(nextView);
  }

  goBack() {
    if (this._historyStack.length === 0) {
      return false;
    }
    const prev = this._historyStack.pop();
    if (prev.kind === 'problem' && prev.payload) {
      this._currentProblem = prev.payload;
    }
    this._currentView = prev;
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
    this._currentTrainingFilters = {
      type: String(filters.type || listData.type || 'official'),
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

  _buildNavBar(kind) {
    const backDisabled = this._historyStack.length === 0 ? 'disabled' : '';
    const hasProblem = Boolean(this._currentProblem);
    return `
      <nav class="top-nav">
        <button class="nav-btn" data-action="goBack" ${backDisabled} title="返回上一页 (Alt+L Backspace)">← 返回</button>
        <div class="nav-tabs">
          <button class="nav-tab ${kind === 'problemList' ? 'active' : ''}" data-nav="problemList">题库</button>
          <button class="nav-tab ${kind === 'trainingList' || kind === 'trainingDetail' ? 'active' : ''}" data-nav="trainingList">题单</button>
          <button class="nav-tab ${kind === 'problem' ? 'active' : ''}" data-nav="problem" ${hasProblem ? '' : 'disabled'}>当前题目</button>
          <button class="nav-tab ${kind === 'solution' ? 'active' : ''}" data-nav="solution" ${hasProblem ? '' : 'disabled'}>题解</button>
        </div>
        <button class="nav-btn right" data-action="openExternal" title="在浏览器中打开 (Alt+L W)">网页打开</button>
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

    const rows = (listData.result || [])
      .map((item) => {
        const diff = getDifficultyInfo(item.difficulty);
        const rate = formatAcRate(item.totalAccepted, item.totalSubmit);
        return `
          <tr class="clickable-row" data-open-pid="${escapeHtml(item.pid)}">
            <td class="pid-cell">${escapeHtml(item.pid)}</td>
            <td class="title-cell">${escapeHtml(item.name || item.title || item.pid)}</td>
            <td><span class="diff-pill" style="background:${diff.color};">${escapeHtml(diff.name)}</span></td>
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
      </section>
      <div class="list-meta">共 <strong>${total}</strong> 题 &nbsp;·&nbsp; 第 <strong>${page}</strong> / ${totalPages} 页（点击行原地打开，不新开标签页）</div>
      <table class="data-table">
        <thead>
          <tr><th>题号</th><th>题目名称</th><th>难度</th><th>通过率</th></tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="4" class="empty">没有符合条件的题目</td></tr>'}
        </tbody>
      </table>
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

    const rows = (listData.result || [])
      .map(
        (t) => `
        <tr class="clickable-row" data-open-training="${escapeHtml(t.id)}">
          <td class="pid-cell">#${escapeHtml(t.id)}</td>
          <td class="title-cell">${escapeHtml(t.name || t.title)}</td>
          <td>${escapeHtml(t.provider?.name || '-')}</td>
          <td class="rate-cell">${escapeHtml(t.problemCount ?? 0)} 题</td>
          <td class="rate-cell">${formatCount(t.markCount)}</td>
        </tr>
      `
      )
      .join('');

    return `
      <section class="filter-bar">
        <select id="tl-type">
          <option value="official" ${filters.type === 'official' ? 'selected' : ''}>官方精选</option>
          <option value="select" ${filters.type === 'select' ? 'selected' : ''}>用户分享</option>
        </select>
        <input id="tl-keyword" type="text" placeholder="搜索题单关键词..." value="${escapeHtml(filters.keyword)}">
        <button class="primary" id="tl-search">搜索</button>
      </section>
      <div class="list-meta">共 <strong>${total}</strong> 个题单 &nbsp;·&nbsp; 第 <strong>${page}</strong> / ${totalPages} 页</div>
      <table class="data-table">
        <thead>
          <tr><th>编号</th><th>题单名称</th><th>创建者</th><th>题数</th><th>收藏</th></tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="5" class="empty">没有找到相关题单</td></tr>'}
        </tbody>
      </table>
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
            <td><span class="diff-pill" style="background:${diff.color};">${escapeHtml(diff.name)}</span></td>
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
      <table class="data-table">
        <thead>
          <tr><th>题号</th><th>题目名称</th><th>难度</th><th>通过率</th></tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="4" class="empty">题单内暂无题目</td></tr>'}
        </tbody>
      </table>
    `;
  }

  _renderProblemBody(p) {
    const diff = getDifficultyInfo(p.difficulty);
    const showTagsOpen = vscode.workspace.getConfiguration('lg').get('showProblemTags', false);
    const tagMap = new Map(this._tags.map((t) => [Number(t.id), t.name]));
    const tagChips = (p.tags || [])
      .map((id) => tagMap.get(Number(id)) || `#${id}`)
      .map((name) => `<span class="chip">${escapeHtml(name)}</span>`)
      .join('');

    const tagsHtml = tagChips
      ? `<details class="tags-box" ${showTagsOpen ? 'open' : ''}>
          <summary>算法标签（${(p.tags || []).length}）</summary>
          <div class="chips">${tagChips}</div>
        </details>`
      : '';

    const metaChips = [
      `<span class="diff-pill" style="background:${diff.color};">${escapeHtml(diff.name)}</span>`,
      p.timeLimit ? `<span class="chip">时间限制: ${escapeHtml(p.timeLimit)}</span>` : '',
      p.memoryLimit ? `<span class="chip">内存限制: ${escapeHtml(p.memoryLimit)}</span>` : '',
      p.totalSubmit ? `<span class="chip">通过 / 提交: ${formatCount(p.totalAccepted)} / ${formatCount(p.totalSubmit)} (${formatAcRate(p.totalAccepted, p.totalSubmit)})</span>` : ''
    ]
      .filter(Boolean)
      .join('');

    const section = (title, md) =>
      md && String(md).trim()
        ? `<section><h2>${title}</h2><article class="content">${renderMarkdown(md)}</article></section>`
        : '';

    const samplesHtml = p.samples.length
      ? `<section class="samples">
          <h2>输入输出样例</h2>
          ${p.samples
            .map(
              (s, idx) => `
            <div class="sample-card">
              <div class="sample-col">
                <div class="sample-head">
                  <span>输入样例 #${idx + 1}</span>
                  <button class="copy-btn" data-copy-id="in-${idx}">复制</button>
                </div>
                <pre id="in-${idx}">${escapeHtml(s.input)}</pre>
              </div>
              <div class="sample-col">
                <div class="sample-head">
                  <span>输出样例 #${idx + 1}</span>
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
        <h1>${escapeHtml(p.pid)} ${escapeHtml(p.title)}</h1>
        <div class="chips">${metaChips}</div>
        ${tagsHtml}
      </div>
      <div class="toolbar">
        <button class="primary" data-action="createCode" title="Alt+L C">开始做题</button>
        <button data-action="localTest" title="Alt+L T">本地测试样例</button>
        <button class="primary" data-action="submitCode" title="Alt+L Enter">提交代码</button>
        <button data-action="openSolutions" title="Alt+L X">查看题解</button>
        <button data-action="prevProblem" title="Alt+L [">上一题</button>
        <button data-action="nextProblem" title="Alt+L ]">下一题</button>
        <button data-action="switchProblem" title="Alt+L S">切换题目</button>
      </div>
      ${section('题目背景', p.background)}
      ${section('题目描述', p.description)}
      ${section('输入格式', p.inputFormat)}
      ${section('输出格式', p.outputFormat)}
      ${samplesHtml}
      ${section('说明 / 提示', p.hint)}
      ${attachHtml}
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

  _renderPage(view) {
    let body = '';
    if (view.kind === 'problemList') {
      body = this._renderProblemListBody(view.payload);
    } else if (view.kind === 'trainingList') {
      body = this._renderTrainingListBody(view.payload);
    } else if (view.kind === 'trainingDetail') {
      body = this._renderTrainingDetailBody(view.payload);
    } else if (view.kind === 'problem') {
      body = this._renderProblemBody(view.payload);
    } else if (view.kind === 'solution') {
      body = this._renderSolutionsBody(view.payload);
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
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 0 18px 40px;
      margin: 0;
      line-height: 1.6;
    }
    .top-nav {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 0;
      margin-bottom: 12px;
      background: var(--vscode-editor-background);
      border-bottom: 1px solid var(--vscode-panel-border);
      flex-wrap: wrap;
    }
    .nav-tabs { display: flex; gap: 4px; flex: 1; }
    .nav-btn, .nav-tab {
      cursor: pointer;
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px;
      padding: 4px 10px;
      font-size: 0.86em;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    .nav-tab.active {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border-color: transparent;
    }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .header { border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 12px; margin-bottom: 14px; }
    h1 { font-size: 1.4em; margin: 0 0 6px; }
    h2 { font-size: 1.12em; margin-top: 18px; border-left: 3px solid var(--vscode-textLink-foreground); padding-left: 8px; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; align-items: center; }
    .chip { font-size: 0.82em; padding: 2px 8px; border-radius: 4px; background: var(--vscode-textCodeBlock-background); color: var(--vscode-descriptionForeground); }
    .diff-pill { font-size: 0.78em; padding: 2px 8px; border-radius: 4px; color: #fff; font-weight: 600; display: inline-block; }
    .tags-box { margin-top: 8px; font-size: 0.86em; color: var(--vscode-descriptionForeground); }
    .tags-box summary { cursor: pointer; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 16px; }
    button {
      cursor: pointer;
      border: 1px solid var(--vscode-button-border, transparent);
      border-radius: 4px;
      padding: 5px 12px;
      font-size: 0.88em;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    button:hover:not(:disabled) { opacity: 0.9; }
    .filter-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; align-items: center; }
    .filter-bar select, .filter-bar input {
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
      border-radius: 4px;
      padding: 5px 8px;
      font-size: 0.88em;
    }
    .filter-bar input { flex: 1; min-width: 160px; }
    .list-meta { font-size: 0.86em; color: var(--vscode-descriptionForeground); margin-bottom: 8px; }
    .data-table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; }
    .data-table th, .data-table td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--vscode-panel-border); }
    .clickable-row { cursor: pointer; }
    .clickable-row:hover { background: var(--vscode-list-hoverBackground); }
    .pid-cell { font-family: var(--vscode-editor-font-family); font-weight: 600; white-space: nowrap; }
    .rate-cell { white-space: nowrap; color: var(--vscode-descriptionForeground); }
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
    .solution-head { display: flex; align-items: center; gap: 8px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 6px; margin-bottom: 8px; }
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
    table { border-collapse: collapse; margin: 10px 0; max-width: 100%; }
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

    document.querySelectorAll('[data-open-pid]').forEach((el) => {
      el.addEventListener('click', () => {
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

    // Problem list filters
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

    // Training list filters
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
