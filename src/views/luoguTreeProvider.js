'use strict';

const vscode = require('vscode');
const { getDifficultyInfo } = require('../api/luoguClient');

const HISTORY_KEY = 'lg.history';
const MAX_HISTORY = 50;

class InfoItem extends vscode.TreeItem {
  constructor(label, description, command, iconId = 'info') {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description = description || '';
    this.iconPath = new vscode.ThemeIcon(iconId);
    if (command) {
      this.command = command;
    }
  }
}

class TrainingItem extends vscode.TreeItem {
  constructor(training) {
    super(training.name || `题单 ${training.id}`, vscode.TreeItemCollapsibleState.Collapsed);
    this.id = `tr-${training.id}`;
    this.training = training;
    this.description = `${training.problemCount ?? 0} 题`;
    this.iconPath = new vscode.ThemeIcon('library');
  }
}

class ProblemItem extends vscode.TreeItem {
  constructor(problem, sequence = null, sequenceTitle = '') {
    const pid = String(problem.pid);
    const name = String(problem.name || problem.title || pid);
    const diff = getDifficultyInfo(problem.difficulty);
    super(`${pid} ${name}`, vscode.TreeItemCollapsibleState.None);
    this.id = `prob-${sequenceTitle}-${pid}`;
    this.description = diff.name;
    this.iconPath = new vscode.ThemeIcon('code');
    this.command = {
      command: 'lg.openProblemFromTree',
      title: '打开题目',
      arguments: [{ pid, contestId: problem.contestId || null, sequence, sequenceTitle }]
    };
  }
}

class TrainingsTreeProvider {
  constructor(client, authManager) {
    this._client = client;
    this._auth = authManager;
    this._onDidChangeTreeData = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChangeTreeData.event;
    this._cache = new Map();
  }

  refresh() {
    this._cache.clear();
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element) {
    return element;
  }

  async getChildren(element) {
    if (!element) {
      const top = [
        new InfoItem(
          '浏览题库（筛选/搜索）',
          'Alt+L B',
          { command: 'lg.problemList', title: '浏览题库' },
          'list-unordered'
        ),
        new InfoItem(
          '打开题单广场',
          'Alt+L D',
          { command: 'lg.trainingList', title: '题单广场' },
          'book'
        )
      ];
      if (!this._auth.isLoggedIn) {
        top.push(
          new InfoItem(
            '点击登录洛谷账号',
            '登录后可提交与看题解',
            { command: 'lg.signin', title: '登录' },
            'sign-in'
          )
        );
      }
      try {
        const res = await this._client.getTrainingList({ type: 'official', page: 1 });
        const trainings = (res.result || []).slice(0, 30).map((t) => new TrainingItem(t));
        return [...top, ...trainings];
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return [...top, new InfoItem('加载官方题单失败', msg, { command: 'lg.refreshTrainings', title: '重试' }, 'error')];
      }
    }

    if (element instanceof TrainingItem) {
      const id = Number(element.training.id);
      if (this._cache.has(id)) {
        return this._cache.get(id);
      }
      try {
        const detail = await this._client.getTrainingDetail(id);
        const items = detail.problems.map(
          (p) => new ProblemItem(p, detail.problems, `题单：${detail.name}`)
        );
        this._cache.set(id, items);
        return items.length ? items : [new InfoItem('题单内暂无题目', '', null, 'circle-slash')];
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return [new InfoItem('加载题单详情失败', msg, null, 'error')];
      }
    }

    return [];
  }
}

class HistoryTreeProvider {
  constructor(context) {
    this._context = context;
    this._onDidChangeTreeData = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChangeTreeData.event;
  }

  getEntries() {
    return this._context.globalState.get(HISTORY_KEY, []);
  }

  async addEntry(problem) {
    if (!problem || !problem.pid) {
      return;
    }
    const key = String(problem.pid);
    const list = this.getEntries().filter((it) => String(it.pid) !== key);
    list.unshift({
      pid: String(problem.pid),
      title: String(problem.title || problem.pid),
      difficulty: Number(problem.difficulty ?? 0),
      contestId: problem.contestId || null,
      visitedAt: Date.now()
    });
    await this._context.globalState.update(HISTORY_KEY, list.slice(0, MAX_HISTORY));
    this._onDidChangeTreeData.fire();
  }

  async clear() {
    await this._context.globalState.update(HISTORY_KEY, []);
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element) {
    return element;
  }

  getChildren() {
    const list = this.getEntries();
    if (!list.length) {
      return [new InfoItem('暂无浏览记录', '', null, 'history')];
    }
    return list.map((it) => new ProblemItem(it, list, '最近浏览'));
  }
}

module.exports = {
  TrainingsTreeProvider,
  HistoryTreeProvider
};
