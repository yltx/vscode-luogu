'use strict';

const crypto = require('crypto');
const vscode = require('vscode');
const {
  BASE_URL,
  getRecordStatusInfo,
  formatMemoryKb,
  isTerminalRecordStatus,
  extractRecordSubtasks
} = require('../api/luoguClient');
const { escapeHtml } = require('./markdownRenderer');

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

class SubmissionWebview {
  constructor(handlers = {}) {
    this._handlers = handlers || {};
    this._panel = null;
    this._lastContext = null;
  }

  show(record, contextInfo = {}) {
    const rid = contextInfo.rid || record?.id || '';
    const title = rid ? `洛谷评测 #${rid}` : '洛谷评测结果';
    this._lastContext = { ...contextInfo, rid };

    if (!this._panel) {
      this._panel = vscode.window.createWebviewPanel(
        'lg.submissionPanel',
        title,
        getViewColumn(),
        { enableScripts: true, retainContextWhenHidden: true }
      );
      this._panel.onDidDispose(() => {
        this._panel = null;
      });
      this._panel.webview.onDidReceiveMessage(async (msg) => {
        if (!msg) {
          return;
        }
        if (msg.type === 'refresh' && typeof this._handlers.onRefresh === 'function') {
          await this._handlers.onRefresh(this._lastContext);
        } else if (msg.type === 'openExternal') {
          const url = this._lastContext?.rid
            ? `${BASE_URL}/record/${this._lastContext.rid}`
            : BASE_URL;
          await vscode.env.openExternal(vscode.Uri.parse(url));
        }
      });
    } else {
      this._panel.title = title;
      this._panel.reveal(this._panel.viewColumn, true);
    }

    this._panel.webview.html = this._buildHtml(record, this._lastContext);
  }

  _buildHtml(record, ctx = {}) {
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
                  <td>#${escapeHtml(tc.id)}</td>
                  <td style="color:${tcInfo.color};font-weight:600;">${escapeHtml(tcInfo.code)} (${escapeHtml(tcInfo.label)})</td>
                  <td>${escapeHtml(tc.score)}</td>
                  <td>${escapeHtml(tc.time)}</td>
                  <td>${escapeHtml(tc.memory)}</td>
                  <td class="desc">${escapeHtml(tc.description)}</td>
                </tr>`;
              })
              .join('');
            return `
              <section>
                <h3>Subtask #${escapeHtml(st.id)} &nbsp; <span style="color:${stInfo.color};">${escapeHtml(stInfo.code)}</span> &nbsp; 得分: ${escapeHtml(st.score)}</h3>
                <table>
                  <thead><tr><th>测试点</th><th>状态</th><th>得分</th><th>耗时</th><th>内存</th><th>说明</th></tr></thead>
                  <tbody>${caseRows}</tbody>
                </table>
              </section>
            `;
          })
          .join('')
      : '';

    const nonce = crypto.randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <title>洛谷评测结果</title>
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 16px 20px; line-height: 1.6; }
    .status-badge { display: inline-block; padding: 4px 12px; border-radius: 999px; color: #fff; font-weight: 700; background: ${statusInfo.color}; }
    .meta { margin-top: 10px; color: var(--vscode-descriptionForeground); font-size: 0.92em; }
    .toolbar { display: flex; gap: 8px; margin: 12px 0; }
    button { cursor: pointer; border: 1px solid var(--vscode-button-border, transparent); border-radius: 4px; padding: 5px 12px; font-size: 0.88em; background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    .notice { margin-top: 10px; padding: 8px 12px; border-radius: 6px; border-left: 3px solid #f39c11; background: var(--vscode-textCodeBlock-background); font-size: 0.9em; }
    pre { background: var(--vscode-textCodeBlock-background); padding: 10px 12px; border-radius: 6px; overflow-x: auto; font-family: var(--vscode-editor-font-family); }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--vscode-panel-border); }
    .desc { color: var(--vscode-descriptionForeground); font-size: 0.86em; }
    h2, h3 { margin-top: 18px; }
  </style>
</head>
<body>
  <h1>${escapeHtml(ctx.title || `评测 #${ctx.rid || ''}`)}</h1>
  <div><span class="status-badge">${escapeHtml(statusInfo.code)} · ${escapeHtml(statusInfo.label)}</span></div>
  <div class="toolbar">
    <button class="primary" data-action="refresh">刷新结果</button>
    <button data-action="openExternal">网页查看</button>
  </div>
  ${noticeHtml}
  <div class="meta">
    得分: <strong>${escapeHtml(score)}</strong> &nbsp;|&nbsp;
    耗时: <strong>${escapeHtml(time)}</strong> &nbsp;|&nbsp;
    内存: <strong>${escapeHtml(memory)}</strong> &nbsp;|&nbsp;
    语言: <strong>${escapeHtml(langLabel)}</strong> &nbsp;|&nbsp;
    记录: <strong>#${escapeHtml(ctx.rid || '-')}</strong>
  </div>
  ${compileHtml}
  ${subtasksHtml}
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        vscode.postMessage({ type: btn.getAttribute('data-action') });
      });
    });
  </script>
</body>
</html>`;
  }
}

module.exports = { SubmissionWebview };
