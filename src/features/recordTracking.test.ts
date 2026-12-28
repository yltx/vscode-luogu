import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchResult = vi.fn();
const subscribeToRecord = vi.fn();
const showWarningMessage = vi.fn();
vi.mock('vscode', () => ({ window: { showWarningMessage } }));
vi.mock('@/utils/api', () => ({ fetchResult }));
vi.mock('@/utils/websocket', () => ({ subscribeToRecord }));
const { trackRecord } = await import('./recordTracking');

function start() {
  const postMessage = vi.fn();
  let close: () => void;
  trackRecord(42, {
    onDidDispose: (callback: () => void) => {
      close = callback;
      return { dispose: vi.fn() };
    },
    webview: { postMessage }
  } as never);
  const push = subscribeToRecord.mock.lastCall![1];
  return { postMessage, push, close: () => close() };
}

const accepted = {
  id: 42,
  status: 12,
  score: 100,
  detail: { judgeResult: { subtasks: [] } }
};
const dispose = vi.fn();
describe('record tracking', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    subscribeToRecord.mockResolvedValue({ dispose });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('recovers from a silent socket and a transient HTTP error', async () => {
    fetchResult
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ record: { id: 42, status: 0 } })
      .mockResolvedValueOnce({ record: accepted });
    const { postMessage, push } = start();
    await vi.runAllTimersAsync();
    push({ id: 42, status: 0 });
    expect(fetchResult).toHaveBeenCalledTimes(3);
    expect(fetchResult).toHaveBeenLastCalledWith(42);
    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'updateRecord',
      data: accepted
    });
    expect(dispose).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows live judging and fetches the final details on a terminal push', async () => {
    fetchResult.mockResolvedValueOnce({ record: accepted });
    const { push, postMessage } = start();
    push({ id: 42, status: 1 });
    push({ id: 42, status: 12 });
    await vi.advanceTimersByTimeAsync(0);
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(postMessage.mock.calls[0][0].data.status).toBe(1);
    expect(postMessage.mock.calls[1][0].data).toEqual(accepted);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not overwrite newer progress with an older HTTP response', async () => {
    let resolve!: (response: unknown) => void;
    fetchResult
      .mockReturnValueOnce(
        new Promise(done => {
          resolve = done;
        })
      )
      .mockResolvedValueOnce({ record: accepted });
    const { postMessage, push } = start();
    await vi.advanceTimersByTimeAsync(2000);
    push({ id: 42, status: 1 });
    push({ id: 42, status: 12 });
    expect(fetchResult).toHaveBeenCalledOnce();
    resolve({ record: { id: 42, status: 0 } });
    await vi.runAllTimersAsync();
    expect(postMessage.mock.calls.map(([m]) => m.data.status)).toEqual([1, 12]);
    expect(postMessage.mock.lastCall![0].data).toEqual(accepted);
  });

  it('keeps a completed push when the detail request fails', async () => {
    fetchResult.mockRejectedValueOnce(new Error('offline'));
    const { postMessage, push } = start();
    push(accepted);
    push({ id: 42, status: 0 });
    await vi.runAllTimersAsync();
    expect(postMessage).toHaveBeenCalledOnce();
    expect(postMessage.mock.lastCall![0].data).toEqual(accepted);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('respects hidden contest results during fallback', async () => {
    fetchResult.mockResolvedValueOnce({
      showStatus: false,
      record: { ...accepted }
    });
    const { postMessage } = start();
    await vi.runAllTimersAsync();
    expect(postMessage.mock.lastCall![0].data.status).toBe(-1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores late HTTP replies and disposes a late socket after the panel closes', async () => {
    let connected!: (connection: unknown) => void;
    subscribeToRecord.mockReturnValueOnce(
      new Promise(done => {
        connected = done;
      })
    );
    let resolve!: (response: unknown) => void;
    fetchResult.mockReturnValueOnce(
      new Promise(done => {
        resolve = done;
      })
    );
    const { close, postMessage } = start();
    await vi.advanceTimersByTimeAsync(2000);
    close();
    connected({ dispose });
    resolve({ record: accepted });
    await vi.runAllTimersAsync();
    expect(dispose).toHaveBeenCalledOnce();
    expect(postMessage).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds retries if the socket fails and the judge keeps waiting', async () => {
    subscribeToRecord.mockRejectedValueOnce(new Error('offline'));
    fetchResult.mockResolvedValue({ record: { id: 42, status: 0 } });
    start();
    await vi.runAllTimersAsync();
    expect(fetchResult).toHaveBeenCalledTimes(12);
    expect(showWarningMessage).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
