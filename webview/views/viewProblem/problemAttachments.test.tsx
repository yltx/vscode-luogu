import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProblemAttachment } from 'luogu-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

vi.mock('@w/webviewRequest', () => ({ default: sendMock }));

const {
  default: ProblemAttachments,
  createAttachmentDownloadRequest,
  requestAttachmentDownload
} = await import('./problemAttachments');

const attachment = (
  overrides: Partial<ProblemAttachment> = {}
): ProblemAttachment => ({
  id: 'attachment-id',
  filename: 'test data.zip',
  size: 2048,
  uploadTime: 0,
  downloadLink: '/fe/api/problem/downloadAttachment/test-data.zip',
  ...overrides
});

const renderAttachments = (attachments?: ProblemAttachment[]) =>
  renderToStaticMarkup(
    <ProblemAttachments pid="P18115" attachments={attachments} />
  );

describe('problem attachments', () => {
  beforeEach(() => {
    sendMock.mockReset();
  });

  it('does not render an attachment section for an empty list', () => {
    expect(renderAttachments([])).toBe('');
  });

  it('does not render when attachment data is missing', () => {
    expect(renderAttachments(undefined)).toBe('');
  });

  it('renders attachment filename, formatted size, and a download button', () => {
    const html = renderAttachments([attachment()]);

    expect(html).toContain('<h2>附件</h2>');
    expect(html).toContain('test data.zip');
    expect(html).toContain('2.00KiB');
    expect(html).toContain('<button');
    expect(html).toContain('type="button"');
    expect(html).toContain('class="attachmentDownload"');
    expect(html).not.toContain('<a');
  });

  it('does not render a size when the attachment size is not available', () => {
    const html = renderAttachments([attachment({ size: undefined })]);

    expect(html).toContain('test data.zip');
    expect(html).not.toContain('attachmentSize');
  });

  it('falls back to a placeholder filename and never renders unsafe links', () => {
    const html = renderAttachments([
      attachment({ filename: '', downloadLink: 'javascript:alert(1)' })
    ]);

    expect(html).toContain('未命名附件');
    expect(html).toContain('class="attachmentDownload"');
    expect(html).not.toContain('<a');
    expect(html).not.toContain('javascript:');
  });

  it('creates a download request without optional fields when they are absent', () => {
    expect(
      createAttachmentDownloadRequest('P18115', attachment())
    ).toStrictEqual({
      pid: 'P18115',
      attachmentId: 'attachment-id',
      filename: 'test data.zip',
      size: 2048
    });
  });

  it('includes contestId when downloading from a contest page', () => {
    expect(
      createAttachmentDownloadRequest('P18115', attachment(), 168)
    ).toStrictEqual({
      pid: 'P18115',
      attachmentId: 'attachment-id',
      filename: 'test data.zip',
      size: 2048,
      contestId: 168
    });
  });

  it('omits invalid sizes and falls back for a missing filename', () => {
    const invalidSizes = [Number.NaN, Number.POSITIVE_INFINITY, -1];

    for (const size of invalidSizes) {
      const request = createAttachmentDownloadRequest(
        'P18115',
        attachment({ filename: '', size })
      );
      expect(request.filename).toBe('未命名附件');
      expect(request).not.toHaveProperty('size');
      expect(request).not.toHaveProperty('contestId');
    }
  });

  it('sends the download request through the host and returns the saved flag', async () => {
    sendMock.mockResolvedValueOnce(true);

    await expect(
      requestAttachmentDownload('P18115', attachment(), 168)
    ).resolves.toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith('DownloadProblemAttachment', {
      pid: 'P18115',
      attachmentId: 'attachment-id',
      filename: 'test data.zip',
      size: 2048,
      contestId: 168
    });
  });

  it('returns false when the user cancels or the download fails', async () => {
    sendMock.mockResolvedValueOnce(false);

    await expect(
      requestAttachmentDownload('P18115', attachment())
    ).resolves.toBe(false);
    expect(sendMock).toHaveBeenCalledWith(
      'DownloadProblemAttachment',
      expect.objectContaining({ pid: 'P18115' })
    );

    sendMock.mockRejectedValueOnce(new Error('network error'));

    await expect(
      requestAttachmentDownload('P18115', attachment())
    ).resolves.toBe(false);
  });
});
