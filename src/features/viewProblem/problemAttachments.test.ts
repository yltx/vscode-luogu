import { beforeEach, describe, expect, it, vi } from 'vitest';

const showSaveDialog = vi.fn();
const showInformationMessage = vi.fn();
const showErrorMessage = vi.fn();
const withProgress = vi.fn();
const writeFile = vi.fn();
const executeCommand = vi.fn();
const workspaceFolders: { uri: { path: string } }[] = [];

vi.mock('vscode', () => ({
  window: {
    showSaveDialog,
    showInformationMessage,
    showErrorMessage,
    withProgress
  },
  workspace: {
    fs: { writeFile },
    get workspaceFolders() {
      return workspaceFolders;
    }
  },
  Uri: {
    joinPath: (base: { path: string }, name: string) => ({
      path: `${base.path}/${name}`
    }),
    file: (path: string) => ({ path })
  },
  ProgressLocation: { Notification: 15 },
  commands: { executeCommand }
}));

vi.mock('@/utils/api', () => ({ downloadProblemAttachment: vi.fn() }));

const { downloadProblemAttachment } = await import('@/utils/api');
const downloadAttachmentMock = vi.mocked(downloadProblemAttachment);
const { downloadProblemAttachmentToDisk, sanitizeAttachmentFilename } =
  await import('./problemAttachments');

const target = { path: '/attachments/chord.zip' };
const request = {
  pid: 'P18115',
  attachmentId: 'bc4dxv7o',
  filename: 'chord.zip'
};

const mockProgress = () => {
  const report = vi.fn();
  withProgress.mockImplementation(
    async (
      _options: unknown,
      task: (
        progress: { report: (value: { message?: string }) => void },
        token: {
          onCancellationRequested: (listener: () => void) => {
            dispose: () => void;
          };
        }
      ) => Promise<unknown>
    ) =>
      task(
        { report },
        { onCancellationRequested: () => ({ dispose: vi.fn() }) }
      )
  );
  return report;
};

describe('sanitizeAttachmentFilename', () => {
  it('keeps ordinary filenames unchanged', () => {
    expect(sanitizeAttachmentFilename('chord.zip', 'bc4dxv7o')).toBe(
      'chord.zip'
    );
    expect(sanitizeAttachmentFilename('和弦.zip', 'bc4dxv7o')).toBe('和弦.zip');
  });

  it('strips path separators so the file cannot escape the target folder', () => {
    for (const filename of ['../evil.sh', '..\\evil.sh', 'a/b\\c']) {
      const sanitized = sanitizeAttachmentFilename(filename, 'bc4dxv7o');
      expect(sanitized).not.toContain('/');
      expect(sanitized).not.toContain('\\');
      expect(sanitized).not.toBe('.');
      expect(sanitized).not.toBe('..');
    }
  });

  it('replaces characters that are illegal on Windows', () => {
    expect(sanitizeAttachmentFilename('a:b*c?d"e<f>g|h.txt', 'id')).toBe(
      'a_b_c_d_e_f_g_h.txt'
    );
  });

  it('removes trailing dots and spaces', () => {
    expect(sanitizeAttachmentFilename('data. . ', 'id')).toBe('data');
  });

  it('falls back to the attachment id for empty or relative names', () => {
    expect(sanitizeAttachmentFilename('', 'bc4dxv7o')).toBe(
      'attachment-bc4dxv7o'
    );
    expect(sanitizeAttachmentFilename('..', 'bc4dxv7o')).toBe(
      'attachment-bc4dxv7o'
    );
    expect(sanitizeAttachmentFilename('   ', 'bc4dxv7o')).toBe(
      'attachment-bc4dxv7o'
    );
  });

  it('sanitizes the fallback attachment id as well', () => {
    expect(sanitizeAttachmentFilename('', '../id')).toBe('attachment-.._id');
    expect(sanitizeAttachmentFilename('', '')).toBe('attachment-file');
  });

  it('prefixes Windows reserved device names', () => {
    expect(sanitizeAttachmentFilename('CON.txt', 'id')).toBe('_CON.txt');
    expect(sanitizeAttachmentFilename('lpt1', 'id')).toBe('_lpt1');
    expect(sanitizeAttachmentFilename('CONIN$', 'id')).toBe('_CONIN$');
    expect(sanitizeAttachmentFilename('conout$.txt', 'id')).toBe(
      '_conout$.txt'
    );
  });

  it('truncates overly long names while keeping the extension', () => {
    const sanitized = sanitizeAttachmentFilename(
      `${'a'.repeat(300)}.zip`,
      'id'
    );
    expect(sanitized.length).toBeLessThanOrEqual(120);
    expect(sanitized.endsWith('.zip')).toBe(true);
  });
});

describe('downloadProblemAttachmentToDisk', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    workspaceFolders.splice(0);
    showSaveDialog.mockResolvedValue(target);
    showInformationMessage.mockResolvedValue(undefined);
    downloadAttachmentMock.mockResolvedValue(new Uint8Array([1, 2, 3]));
    writeFile.mockResolvedValue(undefined);
    mockProgress();
  });

  it('does nothing when the save dialog is cancelled', async () => {
    showSaveDialog.mockResolvedValue(undefined);

    await expect(downloadProblemAttachmentToDisk(request)).resolves.toBe(false);
    expect(downloadAttachmentMock).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('downloads and writes the attachment to the chosen path', async () => {
    await expect(
      downloadProblemAttachmentToDisk({ ...request, size: 1889, contestId: 42 })
    ).resolves.toBe(true);

    expect(downloadAttachmentMock).toHaveBeenCalledWith(
      'P18115',
      'bc4dxv7o',
      expect.objectContaining({ contestId: 42 })
    );
    expect(writeFile).toHaveBeenCalledWith(target, new Uint8Array([1, 2, 3]));
    expect(showInformationMessage).toHaveBeenCalledWith(
      '附件 chord.zip 已保存',
      '在文件夹中显示'
    );
  });

  it('uses the first workspace folder as the default save location', async () => {
    workspaceFolders.push({ uri: { path: '/workspace' } });

    await downloadProblemAttachmentToDisk(request);

    expect(showSaveDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultUri: { path: '/workspace/chord.zip' }
      })
    );
  });

  it('reveals the saved file when the user asks to', async () => {
    showInformationMessage.mockResolvedValue('在文件夹中显示');

    await downloadProblemAttachmentToDisk(request);

    expect(executeCommand).toHaveBeenCalledWith('revealFileInOS', target);
  });

  it('reports download progress using the reported total', async () => {
    const report = mockProgress();
    downloadAttachmentMock.mockImplementation(async (_pid, _id, options) => {
      options?.onProgress?.(1536, 2048);
      return new Uint8Array([1]);
    });

    await expect(downloadProblemAttachmentToDisk(request)).resolves.toBe(true);

    expect(report).toHaveBeenCalledWith({ message: '1.50KiB / 2.00KiB' });
    expect(withProgress).toHaveBeenCalledWith(
      expect.objectContaining({ cancellable: true }),
      expect.any(Function)
    );
  });

  it('falls back to the attachment size when the total is unknown', async () => {
    const report = mockProgress();
    downloadAttachmentMock.mockImplementation(async (_pid, _id, options) => {
      options?.onProgress?.(512, 0);
      return new Uint8Array([1]);
    });

    await expect(
      downloadProblemAttachmentToDisk({ ...request, size: 1024 })
    ).resolves.toBe(true);

    expect(report).toHaveBeenCalledWith({ message: '512B / 1.00KiB' });
  });

  it('shows an error message when the download fails', async () => {
    downloadAttachmentMock.mockRejectedValue(new Error('网络错误'));

    await expect(downloadProblemAttachmentToDisk(request)).resolves.toBe(false);
    expect(showErrorMessage).toHaveBeenCalledWith('下载附件失败：网络错误');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('shows the Luogu error message for Axios failures', async () => {
    const errorBody = new TextEncoder().encode(
      JSON.stringify({ errorMessage: '没有权限下载该附件' })
    );
    downloadAttachmentMock.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 403'), {
        isAxiosError: true,
        response: { data: errorBody }
      })
    );

    await expect(downloadProblemAttachmentToDisk(request)).resolves.toBe(false);

    expect(showErrorMessage).toHaveBeenCalledWith(
      '下载附件失败：没有权限下载该附件'
    );
  });

  it('accepts plain object error bodies and falls back for non-JSON payloads', async () => {
    downloadAttachmentMock.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 403'), {
        isAxiosError: true,
        response: { data: { errorMessage: '对象错误信息' } }
      })
    );

    await expect(downloadProblemAttachmentToDisk(request)).resolves.toBe(false);
    expect(showErrorMessage).toHaveBeenLastCalledWith(
      '下载附件失败：对象错误信息'
    );

    downloadAttachmentMock.mockRejectedValue(
      Object.assign(new Error('Request failed with status code 500'), {
        isAxiosError: true,
        response: { data: new TextEncoder().encode('<html>oops</html>') }
      })
    );

    await expect(downloadProblemAttachmentToDisk(request)).resolves.toBe(false);
    expect(showErrorMessage).toHaveBeenLastCalledWith(
      '下载附件失败：Request failed with status code 500'
    );
  });

  it('treats axios cancellations as user cancellation', async () => {
    downloadAttachmentMock.mockRejectedValue(
      Object.assign(new Error('canceled'), { __CANCEL__: true })
    );

    await expect(downloadProblemAttachmentToDisk(request)).resolves.toBe(false);
    expect(showErrorMessage).not.toHaveBeenCalled();
  });
});
