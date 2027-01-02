'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { LANGUAGES } = require('../api/luoguClient');

const TEMPLATE_LANGS = [
  { label: 'C++ (C++20 / C++17 / C++14 / C++23)', language: 'C++20 with O2', langKey: 'cpp', ext: '.cpp' },
  { label: 'C (C / C with O2)', language: 'C with O2', langKey: 'c', ext: '.c' },
  { label: 'Python 3 (Python 3 / PyPy 3)', language: 'Python 3', langKey: 'python', ext: '.py' },
  { label: 'Java (Java 21 / Java 8)', language: 'Java 21', langKey: 'java', ext: '.java' }
];

function getLanguageSpec(languageName) {
  return LANGUAGES[languageName] || LANGUAGES['C++20 with O2'];
}

function getExtensionForLanguage(languageName) {
  return getLanguageSpec(languageName).ext || '.cpp';
}

function getTemplateLangKey(languageName) {
  return getLanguageSpec(languageName).langKey || 'cpp';
}

function getCommentPrefix(languageName) {
  return getTemplateLangKey(languageName) === 'python' ? '#' : '//';
}

function getBuiltinTemplateBody(languageName) {
  const key = getTemplateLangKey(languageName);
  if (key === 'python') {
    return 'def solve():\n    $0pass\n\nif __name__ == "__main__":\n    solve()\n';
  }
  if (key === 'c') {
    return '#include <stdio.h>\n\nint main(void)\n{\n    $0\n    return 0;\n}\n';
  }
  if (key === 'java') {
    return 'import java.util.*;\n\npublic class Main\n{\n    public static void main(String[] args)\n    {\n        Scanner sc = new Scanner(System.in);\n        $0\n    }\n}\n';
  }
  return '#include <iostream>\nusing namespace std;\n\nint main()\n{\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    $0\n    return 0;\n}\n';
}

function formatLocalDateParts(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return { date, datetime: `${date} ${time}` };
}

function renderTemplateContent(templateText, vars = {}) {
  const allowed = new Set(['pid', 'title', 'fullTitle', 'url', 'date', 'datetime', 'language']);
  return String(templateText || '').replace(/\$\{([a-zA-Z]+)\}/g, (match, key) => {
    if (!allowed.has(key) || !(key in vars)) {
      return match;
    }
    return String(vars[key] ?? '');
  });
}

function extractCursorPosition(text) {
  const raw = String(text || '');
  const idx = raw.indexOf('$0');
  if (idx === -1) {
    return { content: raw, cursor: null };
  }
  const before = raw.slice(0, idx);
  const lines = before.split(/\r?\n/);
  const cursor = {
    line: lines.length - 1,
    character: lines[lines.length - 1].length
  };
  return {
    content: raw.slice(0, idx) + raw.slice(idx + 2),
    cursor
  };
}

function expandTemplatePath(rawPath, activeFolder) {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed === '~') {
    return os.homedir();
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  if (path.isAbsolute(trimmed)) {
    return trimmed;
  }
  return activeFolder ? path.resolve(activeFolder, trimmed) : path.resolve(trimmed);
}

function getManagedTemplatePath(globalStorageDir, languageName) {
  if (!globalStorageDir) {
    return '';
  }
  return path.join(globalStorageDir, 'templates', `template${getExtensionForLanguage(languageName)}`);
}

function readFileIfRegular(filePath) {
  if (!filePath) {
    return null;
  }
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return null;
    }
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function resolveCustomTemplate({ language, configuredFiles, globalStorageDir, activeFolder } = {}) {
  const langKey = getTemplateLangKey(language);
  const configuredRaw =
    configuredFiles && typeof configuredFiles === 'object' ? configuredFiles[langKey] : '';
  if (typeof configuredRaw === 'string' && configuredRaw.trim()) {
    const resolvedPath = expandTemplatePath(configuredRaw, activeFolder);
    const content = readFileIfRegular(resolvedPath);
    if (content !== null) {
      return { content, source: 'configured', filePath: resolvedPath };
    }
  }

  const managedPath = getManagedTemplatePath(globalStorageDir, language);
  const managedContent = readFileIfRegular(managedPath);
  if (managedContent !== null) {
    return { content: managedContent, source: 'managed', filePath: managedPath };
  }

  return null;
}

function sanitizeFileName(name) {
  return String(name || 'problem')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 64);
}

function resolveSolutionFilePath({ targetDir, problem, language, fileNameStyle = 'pid' }) {
  const ext = getExtensionForLanguage(language);
  const pid = sanitizeFileName(problem.pid || 'problem');
  if (fileNameStyle === 'title') {
    const title = sanitizeFileName(problem.title || '');
    const base = title && title !== pid ? `${pid}_${title}` : pid;
    return path.join(targetDir, `${base}${ext}`);
  }
  return path.join(targetDir, `${pid}${ext}`);
}

function parseLuoguHeader(text) {
  const head = String(text || '').split(/\r?\n/).slice(0, 20);
  for (const line of head) {
    if (!line.includes('@luogu')) {
      continue;
    }
    const pidMatch = line.match(/pid=([^\s]+)/i);
    if (pidMatch) {
      const cidMatch = line.match(/contestId=(\d+)/i);
      return {
        pid: pidMatch[1],
        contestId: cidMatch ? Number(cidMatch[1]) : null
      };
    }
  }
  return null;
}

function inferPidFromFileName(filePath) {
  const base = path.basename(String(filePath || ''), path.extname(String(filePath || '')));
  const m = base.match(/^(P\d+|B\d+|CF\d+[A-Za-z0-9_]*|AT_[A-Za-z0-9_]+|SP\d+[A-Za-z0-9_]*|UVA\d+|U\d+|T\d+)(?:[_\-\s.]|$)/i);
  if (!m) {
    return null;
  }
  const token = m[1];
  return /^AT_/i.test(token) ? `AT_${token.slice(3)}` : token.toUpperCase();
}

function buildStarterCodeWithCursor({
  pid,
  contestId = null,
  title = '',
  language = 'C++20 with O2',
  customTemplate = '',
  url = '',
  now = new Date()
}) {
  const comment = getCommentPrefix(language);
  const headerParts = [`${comment} @luogu pid=${pid}`];
  if (contestId) {
    headerParts.push(`contestId=${contestId}`);
  }
  const header = headerParts.join(' ');
  const fullTitle = [pid, title].filter(Boolean).join(' ');
  const titleLine = fullTitle ? `${comment} ${fullTitle}` : '';
  const top = [header, titleLine].filter(Boolean).join('\n');

  const resolvedUrl =
    url || `https://www.luogu.com.cn/problem/${encodeURIComponent(pid)}${contestId ? `?contestId=${contestId}` : ''}`;
  const { date, datetime } = formatLocalDateParts(now);

  let rawOutput;
  if (typeof customTemplate === 'string' && customTemplate.trim() !== '') {
    const rendered = renderTemplateContent(customTemplate, {
      pid,
      title,
      fullTitle,
      url: resolvedUrl,
      date,
      datetime,
      language
    });
    const combined = rendered.includes('@luogu') ? rendered : `${header}\n\n${rendered}`;
    rawOutput = combined.endsWith('\n') ? combined : `${combined}\n`;
  } else {
    rawOutput = `${top}\n\n${getBuiltinTemplateBody(language)}`;
  }

  return extractCursorPosition(rawOutput);
}

function resolveTargetDirectory(configuredDir, activeFolder) {
  const custom = String(configuredDir || '').trim();
  if (custom) {
    return custom;
  }

  if (activeFolder) {
    if (path.basename(activeFolder).toLowerCase() === 'luogu') {
      return activeFolder;
    }
    try {
      const entries = fs.readdirSync(activeFolder, { withFileTypes: true });
      const existing = entries.find(
        (entry) => entry.isDirectory() && entry.name.toLowerCase() === 'luogu'
      );
      if (existing) {
        return path.join(activeFolder, existing.name);
      }
    } catch {
      // Ignore read errors
    }
    return path.join(activeFolder, 'Luogu');
  }

  return path.join(os.homedir(), 'Luogu');
}

async function createOrOpenSolutionFile(problem, language, vscode, context = null) {
  const cfg = vscode.workspace.getConfiguration('lg');
  const configuredDir = String(cfg.get('workspaceFolder') || '').trim();
  const configuredFiles = cfg.get('templateFiles', {});
  const fileNameStyle = String(cfg.get('fileNameStyle', 'pid') || 'pid').trim();
  const globalStorageDir = context && context.globalStorageUri ? context.globalStorageUri.fsPath : '';
  const activeFolder = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
  const targetDir = resolveTargetDirectory(configuredDir, activeFolder);

  const filePath = resolveSolutionFilePath({ targetDir, problem, language, fileNameStyle });
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  let cursor = null;
  if (!fs.existsSync(filePath)) {
    const custom = resolveCustomTemplate({ language, configuredFiles, globalStorageDir, activeFolder });
    const built = buildStarterCodeWithCursor({
      pid: problem.pid,
      contestId: problem.contestId || null,
      title: problem.title || '',
      language,
      customTemplate: custom ? custom.content : '',
      url: problem.url || ''
    });
    fs.writeFileSync(filePath, built.content, 'utf8');
    cursor = built.cursor;
  }

  const doc = await vscode.workspace.openTextDocument(filePath);
  const editor = await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.One,
    preview: false
  });
  if (cursor && editor) {
    const pos = new vscode.Position(cursor.line, cursor.character);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos));
  }
  return filePath;
}

async function editStarterTemplate(vscode, context) {
  const cfg = vscode.workspace.getConfiguration('lg');
  const configuredFiles = cfg.get('templateFiles', {});
  const defaultLanguage = String(cfg.get('defaultLanguage', 'C++20 with O2'));
  const globalStorageDir = context && context.globalStorageUri ? context.globalStorageUri.fsPath : '';
  const activeFolder = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;

  const items = TEMPLATE_LANGS.map((lang) => {
    const resolved = resolveCustomTemplate({
      language: lang.language,
      configuredFiles,
      globalStorageDir,
      activeFolder
    });
    const isCurrent = getTemplateLangKey(defaultLanguage) === lang.langKey;
    let status = '使用内置默认（Allman 风格）';
    if (resolved && resolved.source === 'configured') {
      status = `外部文件: ${resolved.filePath}`;
    } else if (resolved && resolved.source === 'managed') {
      status = '已自定义（插件模板文件）';
    }
    return {
      label: `${lang.label}${isCurrent ? '（当前默认）' : ''}`,
      description: status,
      lang
    };
  });

  items.push({
    label: '$(discard) 重置某语言缺省源为内置默认',
    description: '移除插件保存的自定义模板文件',
    action: 'reset'
  });

  const picked = await vscode.window.showQuickPick(items, {
    title: '编辑洛谷自定义缺省源',
    placeHolder: '选择要编辑的语言模板'
  });
  if (!picked) {
    return;
  }

  if (picked.action === 'reset') {
    const resetTarget = await vscode.window.showQuickPick(
      TEMPLATE_LANGS.map((lang) => ({ label: lang.label, lang })),
      { title: '选择要重置的语言模板' }
    );
    if (!resetTarget) {
      return;
    }
    const managedPath = getManagedTemplatePath(globalStorageDir, resetTarget.lang.language);
    if (managedPath && fs.existsSync(managedPath)) {
      fs.unlinkSync(managedPath);
      vscode.window.showInformationMessage(`已将 ${resetTarget.lang.label} 缺省源重置为内置默认。`);
    } else {
      vscode.window.showInformationMessage(`${resetTarget.lang.label} 当前已使用内置默认模板。`);
    }
    return;
  }

  const { language, langKey, label } = picked.lang;
  const configuredRaw =
    configuredFiles && typeof configuredFiles === 'object' ? String(configuredFiles[langKey] || '').trim() : '';
  const targetPath = configuredRaw
    ? expandTemplatePath(configuredRaw, activeFolder)
    : getManagedTemplatePath(globalStorageDir, language);

  if (!targetPath) {
    vscode.window.showErrorMessage('未能确定模板文件路径，请检查 lg.templateFiles 设置。');
    return;
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (!fs.existsSync(targetPath)) {
    fs.writeFileSync(targetPath, getBuiltinTemplateBody(language), 'utf8');
  }

  const doc = await vscode.workspace.openTextDocument(targetPath);
  await vscode.window.showTextDocument(doc, { preview: false });
  vscode.window.showInformationMessage(
    `已打开 ${label} 缺省源模板（支持占位符: \${pid}, \${title}, \${fullTitle}, \${url}, \${date}, \${datetime}, \${language} 及光标定位 $0）。`
  );
}

module.exports = {
  getLanguageSpec,
  getExtensionForLanguage,
  getTemplateLangKey,
  getBuiltinTemplateBody,
  renderTemplateContent,
  extractCursorPosition,
  resolveCustomTemplate,
  parseLuoguHeader,
  inferPidFromFileName,
  buildStarterCodeWithCursor,
  resolveTargetDirectory,
  resolveSolutionFilePath,
  createOrOpenSolutionFile,
  editStarterTemplate
};
