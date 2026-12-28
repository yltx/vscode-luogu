import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const executeCommand = vi.fn();
const showInputBox = vi.fn();
const showWarningMessage = vi.fn();
const showInformationMessage = vi.fn();
const showErrorMessage = vi.fn();
const dispose = vi.fn();
const writeText = vi.fn();
const openExternal = vi.fn();

vi.mock('vscode', () => ({
  commands: { executeCommand },
  ViewColumn: { Active: 1 },
  Uri: { parse: (url: string) => url },
  env: { clipboard: { writeText }, openExternal },
  window: {
    showInputBox,
    showWarningMessage,
    showInformationMessage,
    showErrorMessage,
    createWebviewPanel: () => ({ webview: {}, dispose })
  }
}));
vi.mock('./contest/contestMonitor', () => ({ getContestMonitor: vi.fn() }));

const { axios } = await import('@/utils/api');
const { submitDocument } = await import('./submit');
const submit = (cid?: number, O2?: true) =>
  submitDocument({ pid: 'P1001', cid }, { getText: () => 'code' } as never, {
    id: 27,
    O2
  });

const challenge = (type: string) => ({
  isAxiosError: true,
  response: {
    status: 403,
    data: { errorType: 'CaptchaChallengeException', errorData: { type } }
  }
});

describe('judge submissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('luogu', {
      authProvider: { cookie: async () => ({ uid: 1 }) }
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openExternal.mockResolvedValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('passes the contest and boolean opt2 to v4, then opens that record', async () => {
    const post = vi
      .spyOn(axios, 'post')
      .mockResolvedValue({ data: { rid: 42 }, status: 200 });
    expect(await submit(123, true)).toBe(true);
    expect(post).toHaveBeenCalledWith(
      '/v4.api/judge/submit/P1001',
      { code: 'code', lang: 27, opt2: true },
      expect.objectContaining({ params: { contestId: 123 } })
    );
    expect(executeCommand).toHaveBeenCalledWith('luogu.record', 42);
  });

  it.each([undefined, 0, -1, 3.5, 'abc', Number.MAX_SAFE_INTEGER + 1])(
    'does not look up an invalid record ID (%s)',
    async rid => {
      const post = vi
        .spyOn(axios, 'post')
        .mockResolvedValue({ status: 200, data: { rid } });
      expect(await submit()).toBe(false);
      expect(showErrorMessage).toHaveBeenCalledWith(
        expect.stringContaining('评测编号')
      );
      expect(executeCommand).not.toHaveBeenCalled();
      expect(post).toHaveBeenCalledTimes(1);
    }
  );
  it('does not retry an ambiguous network failure or log the request', async () => {
    const post = vi
      .spyOn(axios, 'post')
      .mockRejectedValue({ isAxiosError: true, config: { data: 'private' } });
    expect(await submit()).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    expect(executeCommand).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      'Error when 提交代码',
      expect.any(Error)
    );
  });
  it('retries only after the user enters the image captcha', async () => {
    const post = vi
      .spyOn(axios, 'post')
      .mockRejectedValueOnce(challenge('IMAGE'))
      .mockResolvedValueOnce({ status: 200, data: { data: { rid: '42' } } });
    const get = vi
      .spyOn(axios, 'get')
      .mockResolvedValue({ data: Buffer.from('png') });
    showInputBox.mockResolvedValueOnce(' abc ');
    expect(await submit()).toBe(true);
    expect(get).toHaveBeenCalledWith('/lg4/captcha', expect.anything());
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1]).toEqual({
      code: 'code',
      lang: 27,
      opt2: false,
      captcha: 'abc'
    });
    expect(executeCommand).toHaveBeenCalledWith('luogu.record', 42);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
  it('cancels an image challenge without opening a record or resubmitting', async () => {
    const post = vi.spyOn(axios, 'post').mockRejectedValue(challenge('IMAGE'));
    vi.spyOn(axios, 'get').mockResolvedValue({ data: Buffer.from('png') });
    showInputBox.mockResolvedValueOnce(undefined);
    expect(await submit()).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(executeCommand).not.toHaveBeenCalled();
    expect(showWarningMessage).not.toHaveBeenCalled();
  });
  it('does not open the browser or copy code without a choice', async () => {
    vi.spyOn(axios, 'post').mockRejectedValue(challenge('INTERACTIVE'));
    showWarningMessage.mockResolvedValueOnce(undefined);
    await submit();
    expect(showWarningMessage).toHaveBeenCalledOnce();
    expect(writeText).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });
  it('offers the web form when loading an image fails, without a second POST', async () => {
    const post = vi.spyOn(axios, 'post').mockRejectedValue(challenge('IMAGE'));
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('offline'));
    showWarningMessage.mockResolvedValueOnce('复制代码并打开提交页');
    await submit();
    await vi.waitFor(() =>
      expect(openExternal).toHaveBeenCalledWith(
        'https://www.luogu.com.cn/problem/P1001#submit'
      )
    );
    expect(writeText).toHaveBeenCalledWith('code');
    expect(post).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(executeCommand).not.toHaveBeenCalled();
  });
  it('only opens a newer matching record after the browser handoff', async () => {
    const post = vi
      .spyOn(axios, 'post')
      .mockRejectedValue(challenge('INTERACTIVE'));
    const row = (id: number, pid = 'P1001', cid = 123) => ({
      id,
      problem: { pid },
      contest: { id: cid }
    });
    const records = (...result: ReturnType<typeof row>[]) => ({
      data: { data: { records: { result } } }
    });
    vi.spyOn(axios, 'get')
      .mockResolvedValueOnce(records(row(10)))
      .mockResolvedValueOnce(
        records(row(13, 'P1002'), row(12, 'P1001', 987), row(10), row(11))
      );
    showWarningMessage.mockResolvedValueOnce('只打开提交页');
    showInformationMessage
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('查看新评测');
    await submit(123);
    await vi.waitFor(() =>
      expect(executeCommand).toHaveBeenCalledWith('luogu.record', 11)
    );
    expect(openExternal).toHaveBeenCalledWith(
      'https://www.luogu.com.cn/problem/P1001?contestId=123#submit'
    );
    expect(writeText).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledOnce();
  });
});
