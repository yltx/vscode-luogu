import { isAxiosError, isCancel } from 'axios';
import os from 'os';
import path from 'path';
import * as vscode from 'vscode';

import type MessageTypes from '@w/webviewMessage';
import { downloadProblemAttachment } from '@/utils/api';
import { formatMemory } from '@/utils/stringUtils';

export type DownloadProblemAttachmentRequest =
  MessageTypes['DownloadProblemAttachment']['request']['data'];

const ILLEGAL_FILENAME_CHARACTERS = /[\p{Cc}<>:"/\\|?*]/gu;
const WINDOWS_RESERVED_FILENAME =
  /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)$/i;
const MAX_FILENAME_LENGTH = 120;
const MAX_ATTACHMENT_ID_LENGTH = 64;

const stripUnsafeCharacters = (value: string) =>
  value.replace(ILLEGAL_FILENAME_CHARACTERS, '_').trim();

const stripTrailingDotsAndSpaces = (value: string) =>
  value.replace(/[. ]+$/g, '');

export function sanitizeAttachmentFilename(
  filename: string,
  attachmentId: string
): string {
  const id = stripTrailingDotsAndSpaces(
    stripUnsafeCharacters(attachmentId)
  ).slice(0, MAX_ATTACHMENT_ID_LENGTH);
  const fallback = `attachment-${id || 'file'}`;
  const name = stripTrailingDotsAndSpaces(
    stripUnsafeCharacters(filename ?? '')
  );
  if (!name || name === '.' || name === '..') return fallback;
  const safeName = WINDOWS_RESERVED_FILENAME.test(path.parse(name).name)
    ? `_${name}`
    : name;
  if (safeName.length <= MAX_FILENAME_LENGTH) return safeName;
  const extension = path.parse(safeName).ext.slice(0, 20);
  return safeName.slice(0, MAX_FILENAME_LENGTH - extension.length) + extension;
}

const getDefaultSaveUri = (filename: string) =>
  vscode.Uri.joinPath(
    vscode.workspace.workspaceFolders?.[0]?.uri ??
      vscode.Uri.file(os.homedir()),
    filename
  );

const formatProgress = (loaded: number, total: number) => {
  if (!Number.isFinite(loaded) || loaded < 0) return undefined;
  if (total > 0) return `${formatMemory(loaded)} / ${formatMemory(total)}`;
  return formatMemory(loaded);
};

const extractErrorMessage = (data: unknown): string | undefined => {
  if (data instanceof Uint8Array) {
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(data));
      if (typeof parsed === 'object' && parsed !== null) {
        const message = (parsed as { errorMessage?: unknown }).errorMessage;
        if (typeof message === 'string' && message.length > 0) return message;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }
  if (typeof data === 'object' && data !== null) {
    const message = (data as { errorMessage?: unknown }).errorMessage;
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return undefined;
};

const getDownloadErrorMessage = (error: unknown) => {
  if (isAxiosError(error))
    return extractErrorMessage(error.response?.data) ?? error.message;
  if (error instanceof Error) return error.message;
  return String(error);
};

export async function downloadProblemAttachmentToDisk(
  request: DownloadProblemAttachmentRequest
): Promise<boolean> {
  const filename = sanitizeAttachmentFilename(
    request.filename,
    request.attachmentId
  );
  const target = await vscode.window.showSaveDialog({
    title: `下载 ${request.pid} 的附件`,
    saveLabel: '保存附件',
    defaultUri: getDefaultSaveUri(filename)
  });
  if (!target) return false;

  try {
    const bytes = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `正在下载附件 ${filename}`,
        cancellable: true
      },
      async (progress, token) => {
        const controller = new AbortController();
        const cancellation = token.onCancellationRequested(() =>
          controller.abort()
        );
        try {
          return await downloadProblemAttachment(
            request.pid,
            request.attachmentId,
            {
              contestId: request.contestId,
              signal: controller.signal,
              onProgress: (loaded, total) => {
                const message = formatProgress(
                  loaded,
                  total > 0 ? total : request.size ?? 0
                );
                if (message !== undefined) progress.report({ message });
              }
            }
          );
        } finally {
          cancellation.dispose();
        }
      }
    );
    await vscode.workspace.fs.writeFile(target, bytes);
    const action = await vscode.window.showInformationMessage(
      `附件 ${filename} 已保存`,
      '在文件夹中显示'
    );
    if (action === '在文件夹中显示')
      await vscode.commands.executeCommand('revealFileInOS', target);
    return true;
  } catch (error) {
    if (isCancel(error)) return false;
    vscode.window.showErrorMessage(
      `下载附件失败：${getDownloadErrorMessage(error)}`
    );
    return false;
  }
}
