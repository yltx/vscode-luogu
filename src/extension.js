'use strict';

const vscode = require('vscode');
const {
  BASE_URL,
  DIFFICULTIES,
  PROBLEM_TYPES,
  LANGUAGES,
  LuoguClient,
  parseProblemInput,
  isTerminalRecordStatus,
  getDifficultyInfo
} = require('./api/luoguClient');
const { AuthManager } = require('./auth/authManager');
const {
  parseLuoguHeader,
  inferPidFromFileName,
  createOrOpenSolutionFile,
  editStarterTemplate
} = require('./workspace/codeHelper');
const { runLocalTests } = require('./runner/localTester');
const { WorkspaceWebview } = require('./views/workspaceWebview');
const { TrainingsTreeProvider, HistoryTreeProvider } = require('./views/luoguTreeProvider');

function getDefaultLanguage() {
  return vscode.workspace.getConfiguration('lg').get('defaultLanguage', 'C++20 with O2');
}

function inferLanguageFromDocument(doc) {
  const def = getDefaultLanguage();
  if (!doc) {
    return def;
  }
  const langId = doc.languageId;
  if (langId === 'c') {
    return def.startsWith('C ') || def === 'C' ? def : 'C with O2';
  }
  if (langId === 'cpp') {
    return def.startsWith('C++') ? def : 'C++20 with O2';
  }
  if (langId === 'python') {
    return def === 'PyPy 3' ? 'PyPy 3' : 'Python 3';
  }
  if (langId === 'java') {
    return def === 'Java 8' ? 'Java 8' : 'Java 21';
  }
  if (langId === 'rust') {
    return 'Rust with O2';
  }
  return def;
}

function activate(context) {
  let authManager;
  const client = new LuoguClient(async () => (authManager ? authManager.getCookie() : ''));
  authManager = new AuthManager(context, client);

  const outputChannel = vscode.window.createOutputChannel('Luogu Local Test');
  context.subscriptions.push(outputChannel);

  const trainingsProvider = new TrainingsTreeProvider(client, authManager);
  const historyProvider = new HistoryTreeProvider(context);

  const trainingsView = vscode.window.createTreeView('lg.trainings', {
    treeDataProvider: trainingsProvider,
    showCollapseAll: true
  });
  const historyView = vscode.window.createTreeView('lg.history', {
    treeDataProvider: historyProvider
  });
  context.subscriptions.push(trainingsView, historyView);

  authManager.onDidChange(() => {
    trainingsProvider.refresh();
  });

  // Track last active file editor so Alt+L T / Alt+L Enter still work while focused on the Webview
  let lastActiveEditor =
    vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri.scheme === 'file'
      ? vscode.window.activeTextEditor
      : null;
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor && editor.document.uri.scheme === 'file') {
        lastActiveEditor = editor;
      }
    })
  );

  const resolveCodeEditor = () => {
    const active = vscode.window.activeTextEditor;
    if (active && active.document.uri.scheme === 'file') {
      return active;
    }
    if (lastActiveEditor && !lastActiveEditor.document.isClosed) {
      return lastActiveEditor;
    }
    const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === 'file');
    return visible || active || null;
  };

  let lastRid = null;
  let lastSubmissionCtx = null;
  let lastFailedAction = null;

  const runViewAction = async (loadingText, actionFn) => {
    lastFailedAction = () => runViewAction(loadingText, actionFn);
    workspaceWebview.showLoading(loadingText);
    try {
      await actionFn();
      lastFailedAction = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      workspaceWebview.showError(msg, { canRetry: true });
    }
  };

  const ensureTagsLoaded = async () => {
    try {
      const tags = await client.getTags();
      workspaceWebview.setTags(tags);
    } catch {
      // Non-fatal
    }
  };

  const openProblemList = async (filters = null) => {
    const nextFilters = filters || workspaceWebview.currentFilters;
    await runViewAction('正在加载洛谷题库...', async () => {
      await ensureTagsLoaded();
      const data = await client.getProblemList(nextFilters);
      workspaceWebview.showProblemList(data, nextFilters);
    });
  };

  const openTrainingList = async (filters = null) => {
    const nextFilters = filters || workspaceWebview.currentTrainingFilters;
    await runViewAction('正在加载洛谷题单广场...', async () => {
      const data = await client.getTrainingList(nextFilters);
      workspaceWebview.showTrainingList(data, nextFilters);
    });
  };

  const openTrainingDetail = async (trainingId) => {
    await runViewAction(`正在加载题单 #${trainingId}...`, async () => {
      const detail = await client.getTrainingDetail(trainingId);
      workspaceWebview.showTrainingDetail(detail);
    });
  };

  const openProblem = async (pid, contestId = null) => {
    await runViewAction(`正在加载题目 ${pid}...`, async () => {
      await ensureTagsLoaded();
      const detail = await client.getProblemDetail(pid, contestId);
      workspaceWebview.showProblem(detail);
      await historyProvider.addEntry(detail);
    });
  };

  const openSolutions = async (pid = null, page = 1) => {
    const targetPid = pid || workspaceWebview.currentProblem?.pid;
    if (!targetPid) {
      vscode.window.showWarningMessage('请先打开一道洛谷题目再查看题解。');
      return;
    }
    if (!authManager.isLoggedIn) {
      const ok = await authManager.signIn();
      if (!ok) {
        return;
      }
    }
    await runViewAction(`正在加载 ${targetPid} 题解...`, async () => {
      const data = await client.getSolutions(targetPid, page);
      workspaceWebview.showSolutions(data);
    });
  };

  const stepProblem = async (delta) => {
    const seq = workspaceWebview.getSequence();
    const cur = workspaceWebview.currentProblem;
    if (!seq.items.length) {
      vscode.window.showInformationMessage('请先打开题库列表或题单以建立切题队列。');
      return;
    }
    if (!cur) {
      await openProblem(seq.items[0].pid);
      return;
    }
    const idx = seq.items.findIndex((it) => it.pid === cur.pid);
    if (idx === -1) {
      await switchProblem();
      return;
    }
    const nextIdx = idx + delta;
    if (nextIdx < 0) {
      vscode.window.showInformationMessage('已经是当前列表的第一题了。');
      return;
    }
    if (nextIdx >= seq.items.length) {
      vscode.window.showInformationMessage('已经是当前列表的最后一题了。');
      return;
    }
    await openProblem(seq.items[nextIdx].pid);
  };

  const switchProblem = async () => {
    const seq = workspaceWebview.getSequence();
    if (!seq.items.length) {
      await openProblemList();
      return;
    }
    const curPid = workspaceWebview.currentProblem?.pid || '';
    const picked = await vscode.window.showQuickPick(
      seq.items.map((it) => ({
        label: `${it.pid} ${it.name}`,
        description: `${it.pid === curPid ? '（当前）' : ''}${getDifficultyInfo(it.difficulty).name}`,
        pid: it.pid
      })),
      {
        title: seq.title ? `切换题目 · ${seq.title}` : '切换当前列表题目',
        placeHolder: '使用方向键或输入题号/标题搜索'
      }
    );
    if (picked) {
      await openProblem(picked.pid);
    }
  };

  const handleCreateCode = async (problemArg) => {
    const problem = problemArg || workspaceWebview.currentProblem;
    if (!problem) {
      vscode.window.showWarningMessage('请先打开一道洛谷题目。');
      return;
    }
    try {
      await createOrOpenSolutionFile(problem, getDefaultLanguage(), vscode, context);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`创建代码文件失败：${msg}`);
    }
  };

  const handleLocalTest = async (problemArg) => {
    const editor = resolveCodeEditor();
    if (!editor) {
      vscode.window.showWarningMessage('请先打开要测试的代码文件。');
      return;
    }
    await editor.document.save();
    let targetProblem = problemArg || workspaceWebview.currentProblem;
    if (!targetProblem) {
      const header = parseLuoguHeader(editor.document.getText());
      const pid = header?.pid || inferPidFromFileName(editor.document.fileName);
      if (pid) {
        await openProblem(pid, header?.contestId || null);
        targetProblem = workspaceWebview.currentProblem;
      }
    }
    if (!targetProblem) {
      vscode.window.showWarningMessage('请先打开一道洛谷题目以提取样例。');
      return;
    }
    await runLocalTests({
      vscode,
      outputChannel,
      filePath: editor.document.fileName,
      samples: targetProblem.samples,
      title: `${targetProblem.pid} ${targetProblem.title}`
    });
  };

  const handleSubmit = async (problemArg) => {
    if (!authManager.isLoggedIn) {
      const ok = await authManager.signIn();
      if (!ok) {
        return;
      }
    }
    const editor = resolveCodeEditor();
    if (!editor) {
      vscode.window.showWarningMessage('请先打开要提交的代码文件。');
      return;
    }
    await editor.document.save();
    const code = editor.document.getText();
    const header = parseLuoguHeader(code);
    const activeProb = problemArg || workspaceWebview.currentProblem;
    const pid = header?.pid || inferPidFromFileName(editor.document.fileName) || activeProb?.pid;
    const contestId = header?.contestId || (activeProb?.pid === pid ? activeProb.contestId : null);

    if (!pid) {
      vscode.window.showWarningMessage('未能识别当前文件对应的洛谷题号，请添加 // @luogu pid=P1001 文件头或先打开题目。');
      return;
    }

    const langName = inferLanguageFromDocument(editor.document);
    const spec = LANGUAGES[langName] || LANGUAGES['C++20 with O2'];

    try {
      const submitRes = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `正在提交 ${pid} (${langName})...` },
        () =>
          client.submitCode({
            pid,
            contestId,
            code,
            lang: spec.id,
            opt2: spec.opt2
          })
      );

      if (submitRes.requiresVerification === 'web') {
        const submitUrl = `${BASE_URL}/problem/${encodeURIComponent(pid)}${contestId ? `?contestId=${contestId}` : ''}#submit`;
        const choice = await vscode.window.showWarningMessage(
          `洛谷要求完成人机验证：${submitRes.message}`,
          '在浏览器打开提交页'
        );
        if (choice === '在浏览器打开提交页') {
          await vscode.env.openExternal(vscode.Uri.parse(submitUrl));
        }
        return;
      }

      const rid = submitRes.rid;
      lastRid = rid;
      lastSubmissionCtx = {
        rid,
        pid,
        title: activeProb && activeProb.pid === pid ? `${pid} ${activeProb.title}` : pid,
        language: langName
      };
      workspaceWebview.showSubmission({ id: rid, status: 0 }, { ...lastSubmissionCtx, timedOut: false });

      const finalRecord = await client.pollRecord(
        rid,
        (latest) => {
          workspaceWebview.showSubmission(latest, { ...lastSubmissionCtx, timedOut: false }, { replace: true });
        },
        { shouldStop: () => lastRid !== rid }
      );
      if (lastRid !== rid) {
        return;
      }
      if (!finalRecord || !isTerminalRecordStatus(finalRecord.status)) {
        workspaceWebview.showSubmission(
          finalRecord || { id: rid, status: 0 },
          { ...lastSubmissionCtx, timedOut: true },
          { replace: true }
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`洛谷提交失败：${msg}`);
    }
  };

  const refreshLastSubmission = async () => {
    if (!lastRid) {
      vscode.window.showInformationMessage('暂无最近提交记录。');
      return;
    }
    try {
      const record = await client.getRecord(lastRid);
      workspaceWebview.showSubmission(record, { ...(lastSubmissionCtx || { rid: lastRid }), timedOut: false }, { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`获取评测记录失败：${msg}`);
    }
  };

  const workspaceWebview = new WorkspaceWebview({
    onOpenProblemList: openProblemList,
    onOpenTrainingList: openTrainingList,
    onOpenTrainingDetail: openTrainingDetail,
    onOpenProblem: openProblem,
    onOpenSolutions: openSolutions,
    onCreateCode: handleCreateCode,
    onLocalTest: handleLocalTest,
    onSubmitCode: handleSubmit,
    onStepProblem: stepProblem,
    onSwitchProblem: switchProblem,
    onRetryLast: async () => {
      if (typeof lastFailedAction === 'function') {
        await lastFailedAction();
      }
    },
    onRefreshSubmission: refreshLastSubmission
  });

  const promptOpenProblemOrTraining = async () => {
    const input = await vscode.window.showInputBox({
      title: '打开洛谷题目或题单',
      prompt: '输入题号（如 P1001、B2002、CF1A）或粘贴洛谷题目/题单链接',
      placeHolder: 'P1001 / https://www.luogu.com.cn/problem/P1001 / https://www.luogu.com.cn/training/100',
      ignoreFocusOut: true
    });
    if (!input) {
      return;
    }
    const parsed = parseProblemInput(input);
    if (!parsed) {
      vscode.window.showErrorMessage('无法识别该题号或洛谷链接格式。');
      return;
    }
    if (parsed.kind === 'training') {
      await openTrainingDetail(parsed.trainingId);
    } else {
      await openProblem(parsed.pid, parsed.contestId);
    }
  };

  const randomProblem = async () => {
    const pickedDiff = await vscode.window.showQuickPick(
      [
        { label: '全部难度', value: '' },
        ...DIFFICULTIES.map((d) => ({ label: d.name, value: String(d.id) }))
      ],
      { title: '随机跳题 · 选择难度' }
    );
    if (!pickedDiff) {
      return;
    }
    const pickedType = await vscode.window.showQuickPick(
      PROBLEM_TYPES.map((t) => ({ label: t.name, value: t.id })),
      { title: '随机跳题 · 选择题库' }
    );
    if (!pickedType) {
      return;
    }
    try {
      const filters = {
        type: pickedType.value,
        difficulty: pickedDiff.value,
        tag: '',
        keyword: '',
        page: 1
      };
      const first = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: '正在随机抽题...' },
        () => client.getProblemList(filters)
      );
      if (first.count <= 0) {
        vscode.window.showInformationMessage('没有符合条件的题目。');
        return;
      }
      const totalPages = Math.max(1, Math.ceil(first.count / (first.perPage || 50)));
      const randPage = Math.floor(Math.random() * totalPages) + 1;
      const pageData =
        randPage === 1 ? first : await client.getProblemList({ ...filters, page: randPage });
      if (!pageData.result.length) {
        vscode.window.showInformationMessage('抽到的页面为空，请重试。');
        return;
      }
      const chosen = pageData.result[Math.floor(Math.random() * pageData.result.length)];
      await openProblem(chosen.pid);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`随机跳题失败：${msg}`);
    }
  };

  const selectLanguage = async () => {
    const current = getDefaultLanguage();
    const picked = await vscode.window.showQuickPick(
      Object.keys(LANGUAGES).map((name) => ({
        label: name,
        description: name === current ? '（当前默认）' : `扩展名: ${LANGUAGES[name].ext}`
      })),
      { title: '选择默认洛谷语言' }
    );
    if (!picked) {
      return;
    }
    await vscode.workspace
      .getConfiguration('lg')
      .update('defaultLanguage', picked.label, vscode.ConfigurationTarget.Global);
    vscode.window.showInformationMessage(`已将洛谷默认语言切换为 ${picked.label}`);
  };

  const openCurrentInWeb = async () => {
    const url = workspaceWebview.currentView?.url || BASE_URL;
    await vscode.env.openExternal(vscode.Uri.parse(url));
  };

  const openInBrowser = async () => {
    const commands = new Set(await vscode.commands.getCommands(true));
    if (commands.has('workbench.action.browser.open')) {
      await vscode.commands.executeCommand('workbench.action.browser.open', BASE_URL);
    } else {
      await vscode.commands.executeCommand('simpleBrowser.show', BASE_URL);
    }
  };

  const fate = async () => {
    if (!authManager.isLoggedIn) {
      const ok = await authManager.signIn();
      if (!ok) {
        return;
      }
    }
    try {
      const res = await client.punch();
      if (res && (res.code === 200 || res.code === 201)) {
        vscode.window.showInformationMessage(`洛谷打卡成功：${res.message || '今日已打卡'}`);
      } else {
        vscode.window.showInformationMessage(res?.message || '打卡已完成或今日已打卡。');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`洛谷打卡失败：${msg}`);
    }
  };

  const quickMenu = async () => {
    const lang = getDefaultLanguage();
    const items = [
      { label: '$(list-unordered) 浏览题库', detail: '单面板原地筛选/搜索/翻页，点击题目不新开标签页（Alt+L B）', cmd: 'lg.problemList' },
      { label: '$(library) 浏览题单广场', detail: '单面板浏览官方精选与用户分享题单（Alt+L D）', cmd: 'lg.trainingList' },
      { label: '$(search) 打开题目或题单', detail: '输入题号（如 P1001）或粘贴洛谷链接（Alt+L P）', cmd: 'lg.openProblem' },
      { label: '$(arrow-swap) 切换当前列表题目', detail: '在当前题库页/题单内快速切题（Alt+L S）', cmd: 'lg.switchProblem' },
      { label: '$(arrow-left) 返回上一页', detail: '单面板历史栈回退（Alt+L Backspace）', cmd: 'lg.navigateBack' },
      { label: '$(file-add) 开始做题（创建/打开代码）', detail: '按当前语言 Allman 模板生成代码文件（Alt+L C）', cmd: 'lg.createCode' },
      { label: '$(beaker) 本地测试样例', detail: '自动提取题面样例并在本地编译/运行（Alt+L T）', cmd: 'lg.localTest' },
      { label: '$(cloud-upload) 提交当前代码', detail: '使用新版 v4 评测接口提交并轮询结果（Alt+L Enter）', cmd: 'lg.submitCode' },
      { label: '$(history) 查看最近一次评测', detail: '重新打开最近提交的评测结果（Alt+L R）', cmd: 'lg.lastSubmission' },
      { label: '$(book) 查看当前题目题解', detail: '在当前面板原地切换至题解（Alt+L X）', cmd: 'lg.openSolutions' },
      { label: '$(shuffle) 随机跳题', detail: '按难度和题库随机打开一道题（Alt+L H）', cmd: 'lg.randomProblem' },
      { label: `$(settings-gear) 切换默认语言（当前: ${lang}）`, detail: '一键切换 C++20/17/14/23 / C / Python / Java', cmd: 'lg.selectLanguage' },
      { label: '$(file-code) 编辑自定义缺省源', detail: '自定义 C / C++ / Python / Java 初始代码模板', cmd: 'lg.editTemplate' },
      { label: '$(calendar) 每日打卡', detail: '洛谷每日运势打卡', cmd: 'lg.fate' },
      { label: '$(globe) 内置浏览器打开洛谷', detail: '在 VS Code 内置浏览器打开 https://www.luogu.com.cn', cmd: 'lg.openInBrowser' },
      authManager.isLoggedIn
        ? { label: '$(sign-out) 退出洛谷登录', detail: '清除本地保存的 Cookie', cmd: 'lg.signout' }
        : { label: '$(sign-in) 登录洛谷账号', detail: '拉起独立浏览器自动登录，完成后保存登录态', cmd: 'lg.signin' }
    ];
    const picked = await vscode.window.showQuickPick(items, {
      title: '洛谷 (Luogu) 快捷菜单',
      placeHolder: '所有页面均在右侧单面板内原地切换'
    });
    if (picked) {
      await vscode.commands.executeCommand(picked.cmd);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('lg.quickMenu', quickMenu),
    vscode.commands.registerCommand('lg.signin', () => authManager.signIn()),
    vscode.commands.registerCommand('lg.signout', () => authManager.signOut()),
    vscode.commands.registerCommand('lg.problemList', () => openProblemList()),
    vscode.commands.registerCommand('lg.trainingList', () => openTrainingList()),
    vscode.commands.registerCommand('lg.openProblem', promptOpenProblemOrTraining),
    vscode.commands.registerCommand('lg.openProblemFromTree', async (arg) => {
      if (arg && arg.sequence) {
        workspaceWebview.setSequence(arg.sequence, arg.sequenceTitle || '');
      }
      if (arg && arg.pid) {
        await openProblem(arg.pid, arg.contestId || null);
      }
    }),
    vscode.commands.registerCommand('lg.switchProblem', switchProblem),
    vscode.commands.registerCommand('lg.prevProblem', () => stepProblem(-1)),
    vscode.commands.registerCommand('lg.nextProblem', () => stepProblem(1)),
    vscode.commands.registerCommand('lg.navigateBack', () => {
      if (!workspaceWebview.goBack()) {
        vscode.window.showInformationMessage('已经是当前面板的第一页了。');
      }
    }),
    vscode.commands.registerCommand('lg.openSolutions', () => openSolutions()),
    vscode.commands.registerCommand('lg.randomProblem', randomProblem),
    vscode.commands.registerCommand('lg.createCode', () => handleCreateCode(null)),
    vscode.commands.registerCommand('lg.localTest', () => handleLocalTest(null)),
    vscode.commands.registerCommand('lg.submitCode', () => handleSubmit(null)),
    vscode.commands.registerCommand('lg.lastSubmission', refreshLastSubmission),
    vscode.commands.registerCommand('lg.selectLanguage', selectLanguage),
    vscode.commands.registerCommand('lg.editTemplate', () => editStarterTemplate(vscode, context)),
    vscode.commands.registerCommand('lg.openCurrentInWeb', openCurrentInWeb),
    vscode.commands.registerCommand('lg.openInBrowser', openInBrowser),
    vscode.commands.registerCommand('lg.fate', fate),
    vscode.commands.registerCommand('lg.refreshTrainings', () => trainingsProvider.refresh()),
    vscode.commands.registerCommand('lg.clearHistory', () => historyProvider.clear())
  );

  authManager.initialize();
}

function deactivate() {}

module.exports = { activate, deactivate };
