import {
  API,
  fetchRecords,
  resolveSubmissionProblem,
  submitCode
} from '@/utils/api';
import { getContestMonitor } from './contest/contestMonitor';
import {
  askForCaptcha,
  askForLanguage,
  askForPid,
  guessProblemId,
  processAxiosError
} from '@/utils/workspaceUtils';
import {
  defaultLanguageVersion,
  fileExtToLanguage,
  languageFamily
} from '@/utils/shared';
import type { ProblemSubmissionContext } from '@w/views/viewProblem/submissionTypes';
import * as vscode from 'vscode';
import path from 'path';

type SubmissionProblem =
  | import('@/features/history/historyItem').ProblemHistoryItem
  | { pid: string; cid?: number };
type SubmissionLanguage = { id: number; O2?: true };
type SubmissionLanguageOption = ProblemSubmissionContext['languages'][number];

const getLanguageOptions = (
  languageName: keyof typeof languageFamily
): SubmissionLanguageOption[] => {
  const languageData = languageFamily[languageName];
  return 'id' in languageData
    ? [{ label: languageName, id: languageData.id }]
    : Object.entries(languageData).map(([label, value]) => ({
        label,
        id: value.id,
        ...('O2' in value && value.O2 ? { O2: true as const } : {})
      }));
};

export default function registerSubmitFeature(
  context: vscode.ExtensionContext
) {
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'luogu.sumbitCode',
      async (problem?: SubmissionProblem) => {
        let editor: vscode.TextEditor | undefined =
          vscode.window.activeTextEditor;

        if (!editor) {
          const selectedDocument = await selectOpenDocument();
          if (!selectedDocument) {
            vscode.window.showErrorMessage(
              '您没有选择任何文件，请选择一个文件后重试'
            );
            return false;
          }
          editor = selectedDocument;
        }
        if (!problem) {
          const guessed = guessProblemId(editor.document.fileName);
          if (
            guessed &&
            vscode.workspace
              .getConfiguration('luogu')
              .get('guessProblemID', false)
          )
            problem = guessed;
          else if (
            !(problem = await askForPid(
              guessProblemId(editor.document.fileName)
            ))
          )
            return false;
        }
        if ('type' in problem)
          problem = { pid: problem.pid, cid: problem.contest?.contestId };
        problem = resolveSubmissionProblem(problem, getContestMonitor());
        const lang = await askForLanguage(
          editor.document.fileName.split('.').pop()!
        );
        if (lang === undefined) return false;
        return submitDocument(problem, editor.document, lang);
      }
    )
  );
}

export function getSubmissionContext(
  document?: vscode.TextDocument,
  lastLanguage?: number
): ProblemSubmissionContext {
  if (!document || document.isClosed) {
    const languages = (
      Object.keys(languageFamily) as (keyof typeof languageFamily)[]
    ).flatMap(getLanguageOptions);
    const defaultLanguage =
      languages.find(language => language.id === lastLanguage && language.O2)
        ?.label ??
      languages.find(language => language.id === lastLanguage)?.label;
    return {
      languages,
      defaultLanguage
    };
  }

  const fileName = path.basename(document.fileName);
  const extension = path.extname(fileName).slice(1).toLowerCase();
  const languageName =
    extension in fileExtToLanguage
      ? fileExtToLanguage[extension as keyof typeof fileExtToLanguage]
      : undefined;
  if (!languageName)
    return {
      fileName,
      filePath: document.fileName,
      languages: []
    };

  const languages = getLanguageOptions(languageName);
  const configuredDefault = vscode.workspace
    .getConfiguration('luogu')
    .get<Record<string, string>>('defaultLanguageVersion', {})[languageName];
  const builtInDefault = (
    defaultLanguageVersion as Partial<Record<typeof languageName, string>>
  )[languageName];
  const preferredLanguage = configuredDefault ?? builtInDefault;
  const defaultLanguage = languages.some(
    language => language.label === preferredLanguage
  )
    ? preferredLanguage
    : languages[0]?.label;

  return {
    fileName,
    filePath: document.fileName,
    languages,
    defaultLanguage
  };
}

export async function submitDocument(
  problem: SubmissionProblem,
  document: vscode.TextDocument,
  language: SubmissionLanguage
) {
  if ('type' in problem)
    problem = { pid: problem.pid, cid: problem.contest?.contestId };
  const target = resolveSubmissionProblem(problem, getContestMonitor());
  const code = document.getText();
  const submit = (captcha?: string) =>
    submitCode(target, code, language.id, language.O2, captcha);
  vscode.window.showInformationMessage('正在提交……');
  try {
    let result = await submit();
    if (result === 'image') {
      const captcha = await askForCaptcha().catch(() => null);
      if (captcha === undefined) return false;
      result = captcha ? await submit(captcha) : 'web';
    }
    if (typeof result !== 'number') {
      // 网页验证可能耗时较长，不让题面提交按钮一直停留在等待状态。
      void offerWebSubmission(target, code).catch(
        processAxiosError('网页提交')
      );
      return false;
    }
    vscode.commands.executeCommand('luogu.record', result);
    return true;
  } catch (e) {
    processAxiosError('提交代码')(e);
    return false;
  }
}

async function offerWebSubmission(
  { pid, cid }: { pid: string; cid?: number },
  code: string
) {
  const copy = '复制代码并打开提交页';
  const open = '只打开提交页';
  const choice = await vscode.window.showWarningMessage(
    `请在洛谷网页完成 ${pid} 的验证和提交，并核对语言与 O2 设置。`,
    copy,
    open
  );
  if (choice !== copy && choice !== open) return;

  // 提交前记录当前账号的最大编号，防止把同一道题的旧记录当作本次结果。
  const before = await fetchRecords().catch(() => undefined);
  const lastId =
    before && Math.max(0, ...Object.values(before.result).map(r => r.id));
  if (choice === copy) await vscode.env.clipboard.writeText(code);
  const url = new URL(`problem/${encodeURIComponent(pid)}`, API.baseURL);
  if (cid) url.searchParams.set('contestId', String(cid));
  url.hash = 'submit';
  if (!(await vscode.env.openExternal(vscode.Uri.parse(url.href))))
    throw new Error(`无法打开提交页，请访问 ${url.href}`);

  if (lastId === undefined) {
    vscode.window.showInformationMessage(
      '网页提交后可使用“查看最近一次评测”命令。'
    );
    return;
  }
  const check = '查看新评测';
  const action = await vscode.window.showInformationMessage(
    `在网页提交 ${pid} 后，点击“查看新评测”获取结果。`,
    check
  );
  if (action !== check) return;
  const { result } = await fetchRecords();
  const record = Object.values(result).find(
    r =>
      Number.isSafeInteger(r.id) &&
      r.id > lastId &&
      r.problem.pid.toUpperCase() === pid.toUpperCase() &&
      r.contest?.id === cid
  );
  if (record) vscode.commands.executeCommand('luogu.record', record.id);
  else
    vscode.window.showInformationMessage(
      `未找到 ${pid} 的新记录，请核对网页账号和提交状态，稍后再查看评测。`
    );
}

export async function selectOpenDocument(): Promise<
  vscode.TextEditor | undefined
> {
  const res = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectMany: false,
    canSelectFolders: false,
    title: '选择要提交的文件'
  });
  if (res && res.length > 0) {
    const document = await vscode.workspace.openTextDocument(res[0]);
    return await vscode.window.showTextDocument(document);
  }
  return undefined;
}
