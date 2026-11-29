const { default: React, useState } = await import('react');
const { FontAwesomeIcon } = await import('@fortawesome/react-fontawesome');
const { faDownload } = await import('@fortawesome/free-solid-svg-icons');
const { default: send } = await import('@w/webviewRequest');
const { formatMemory } = await import('@/utils/stringUtils');

import type { ProblemAttachment } from 'luogu-api';

const FALLBACK_FILENAME = '未命名附件';

/**
 * 与扩展 Host 约定的附件下载请求体，对应 `DownloadProblemAttachment` 消息。
 */
export interface DownloadProblemAttachmentRequest {
  pid: string;
  attachmentId: string;
  filename: string;
  size?: number;
  contestId?: number;
}

const resolveFilename = (attachment: ProblemAttachment) =>
  attachment.filename || FALLBACK_FILENAME;

/**
 * 构造附件下载请求。`size` 仅在为有限的非负数时携带，`contestId` 仅在提供时携带，
 * 避免向 Host 发送无意义的可选字段。
 */
export function createAttachmentDownloadRequest(
  pid: string,
  attachment: ProblemAttachment,
  contestId?: number
): DownloadProblemAttachmentRequest {
  const request: DownloadProblemAttachmentRequest = {
    pid,
    attachmentId: attachment.id,
    filename: resolveFilename(attachment)
  };
  const size = attachment.size;
  if (Number.isFinite(size) && size >= 0) request.size = size;
  if (contestId !== undefined) request.contestId = contestId;
  return request;
}

export async function requestAttachmentDownload(
  pid: string,
  attachment: ProblemAttachment,
  contestId?: number
): Promise<boolean> {
  try {
    return await send(
      'DownloadProblemAttachment',
      createAttachmentDownloadRequest(pid, attachment, contestId)
    );
  } catch {
    return false;
  }
}

export default function ProblemAttachments({
  pid,
  contestId,
  attachments
}: {
  pid: string;
  contestId?: number;
  attachments?: ProblemAttachment[];
}) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  if (!attachments?.length) return null;

  const startDownload = (attachment: ProblemAttachment) => {
    if (pendingId !== null) return;
    setPendingId(attachment.id);
    void requestAttachmentDownload(pid, attachment, contestId).finally(() =>
      setPendingId(current => (current === attachment.id ? null : current))
    );
  };

  return (
    <section className="problemAttachments">
      <h2>附件</h2>
      <ul>
        {attachments.map(attachment => {
          const filename = resolveFilename(attachment);
          const pending = pendingId === attachment.id;
          const size = attachment.size;
          return (
            <li key={attachment.id}>
              <button
                type="button"
                className="attachmentDownload"
                disabled={pendingId !== null}
                title={`下载 ${filename}`}
                onClick={() => startDownload(attachment)}
              >
                <FontAwesomeIcon icon={faDownload} />
                <span className="attachmentFilename">
                  {pending ? '下载中…' : filename}
                </span>
                {Number.isFinite(size) && size >= 0 && (
                  <span className="attachmentSize">{formatMemory(size)}</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
