'use strict';

const vscode = require('vscode');
const { BASE_URL, normalizeCookie, parseLuoguResponse } = require('../api/luoguClient');
const { loginWithBrowser } = require('./browserLogin');

const SECRET_KEY = 'lg.cookie';
const LOGIN_URL = `${BASE_URL}/auth/login`;

class AuthManager {
  constructor(context, client) {
    this._context = context;
    this._client = client;
    this._user = null;
    this._onDidChange = new vscode.EventEmitter();
    this.onDidChange = this._onDidChange.event;

    this._statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 96);
    this._statusBar.command = 'lg.quickMenu';
    this._updateStatusBar();
    this._statusBar.show();
    context.subscriptions.push(this._statusBar, this._onDidChange);
  }

  get user() {
    return this._user;
  }

  get isLoggedIn() {
    return Boolean(this._user && Number(this._user.uid) > 0);
  }

  async getCookie() {
    return (await this._context.secrets.get(SECRET_KEY)) || '';
  }

  async initialize() {
    const cookie = await this.getCookie();
    if (!cookie) {
      this._user = null;
      this._updateStatusBar();
      return;
    }
    try {
      this._user = await this._client.getCurrentUser();
    } catch {
      this._user = null;
    }
    this._updateStatusBar();
    this._onDidChange.fire(this._user);
  }

  async signIn() {
    try {
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: '请在弹出的浏览器中登录洛谷，登录成功后将自动完成...',
          cancellable: true
        },
        async (_progress, token) =>
          loginWithBrowser({
            loginUrl: LOGIN_URL,
            cancellationToken: token,
            validateCookie: async (cookieStr) => {
              const res = await fetch(`${BASE_URL}/user/setting?_contentOnly=1`, {
                headers: {
                  'x-lentille-request': 'content-only',
                  'X-Requested-With': 'XMLHttpRequest',
                  Referer: `${BASE_URL}/`,
                  Cookie: cookieStr
                }
              });
              const text = await res.text();
              const parsed = parseLuoguResponse(text, res.headers.get('content-type') || '');
              const user = parsed.user || parsed.data?.user;
              if (user && Number(user.uid) > 0) {
                return user;
              }
              return null;
            }
          })
      );

      if (!result) {
        return false;
      }

      await this._context.secrets.store(SECRET_KEY, result.cookie);
      this._user = result.user;
      this._updateStatusBar();
      this._onDidChange.fire(this._user);
      vscode.window.showInformationMessage(`洛谷登录成功：${this._getDisplayName()}`);
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const choice = await vscode.window.showErrorMessage(
        `洛谷自动登录失败：${message}`,
        '改用手动粘贴 Cookie'
      );
      if (choice === '改用手动粘贴 Cookie') {
        return this._promptAndValidateCookie();
      }
      return false;
    }
  }

  async _promptAndValidateCookie() {
    const input = await vscode.window.showInputBox({
      title: '粘贴 Cookie 登录洛谷',
      prompt: '请输入浏览器中的 _uid=...; __client_id=...（将安全保存于 VS Code SecretStorage）',
      placeHolder: '_uid=12345; __client_id=abcdef...',
      password: true,
      ignoreFocusOut: true
    });

    if (!input) {
      return false;
    }

    const normalized = normalizeCookie(input);
    if (!normalized) {
      vscode.window.showErrorMessage('Cookie 不能为空。');
      return false;
    }

    const previousCookie = await this.getCookie();
    await this._context.secrets.store(SECRET_KEY, normalized);

    try {
      const user = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: '正在验证洛谷登录态...' },
        async () => this._client.getCurrentUser()
      );
      if (!user) {
        throw new Error('Cookie 无效或未登录。');
      }
      this._user = user;
      this._updateStatusBar();
      this._onDidChange.fire(this._user);
      vscode.window.showInformationMessage(`洛谷登录成功：${this._getDisplayName()}`);
      return true;
    } catch (err) {
      if (previousCookie) {
        await this._context.secrets.store(SECRET_KEY, previousCookie);
      } else {
        await this._context.secrets.delete(SECRET_KEY);
      }
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`洛谷登录失败：${message}`);
      return false;
    }
  }

  async signOut() {
    await this._context.secrets.delete(SECRET_KEY);
    this._user = null;
    this._updateStatusBar();
    this._onDidChange.fire(null);
    vscode.window.showInformationMessage('已退出洛谷登录。');
  }

  _getDisplayName() {
    if (!this._user) {
      return '未登录';
    }
    return this._user.name || `uid ${this._user.uid}`;
  }

  _updateStatusBar() {
    if (this.isLoggedIn) {
      this._statusBar.text = `$(book) 洛谷: ${this._getDisplayName()}`;
      this._statusBar.tooltip = '点击打开洛谷快捷菜单 (Alt+L L)';
    } else {
      this._statusBar.text = '$(sign-in) 洛谷: 未登录';
      this._statusBar.tooltip = '点击打开洛谷快捷菜单或登录 (Alt+L L)';
    }
  }
}

module.exports = { AuthManager };
