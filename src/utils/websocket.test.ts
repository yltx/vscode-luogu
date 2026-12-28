import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { gzipSync } from 'zlib';

class FakeSocket extends EventEmitter {
  static OPEN = 1;
  static instance: FakeSocket;
  readyState = FakeSocket.OPEN;
  send = vi.fn();
  close = vi.fn();

  constructor(readonly url: string) {
    super();
    FakeSocket.instance = this;
  }
}

vi.mock('ws', () => ({ default: FakeSocket }));
vi.mock('./workspaceUtils', () => ({ cookieString: () => 'test' }));
const { subscribeToRecord } = await import('./websocket');

describe('ws2 record subscription', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('luogu', {
      authProvider: { cookie: async () => ({ uid: 1 }) }
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('subscribes on open, renews heartbeats, and stops on close', async () => {
    const connection = await subscribeToRecord(42, vi.fn());
    const ws = FakeSocket.instance;
    expect(ws.url).toBe('wss://ws2.luogu.com.cn/ws');
    ws.emit('open');
    expect(ws.send).toHaveBeenNthCalledWith(
      1,
      Buffer.from([9, ...Buffer.from('Record:42'), 0xc0])
    );
    expect(ws.send).toHaveBeenNthCalledWith(2, Buffer.from([0, 0xc0]));
    vi.advanceTimersByTime(20000);
    expect(ws.send).toHaveBeenCalledTimes(4);
    ws.emit('close');
    connection.dispose();
    expect(ws.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('accepts welcome and gzipped updates for this channel and ID only', async () => {
    const update = vi.fn();
    const connection = await subscribeToRecord(42, update);
    const send = (channel: string, type: number, body: Buffer) =>
      FakeSocket.instance.emit(
        'message',
        Buffer.concat([
          Buffer.from([channel.length]),
          Buffer.from(channel),
          Buffer.from([type]),
          body
        ]),
        true
      );
    const payload = (id: number, status: number) =>
      Buffer.from(
        JSON.stringify({
          record: {
            id,
            status,
            time: '23',
            memory: null,
            score: '0',
            detail: {}
          }
        })
      );
    send('Record:42', 1, payload(42, 0));
    send('Record:42', 16, gzipSync(payload(42, 12)));
    send('Record:43', 16, payload(42, 12));
    send('Record:42', 16, payload(43, 12));
    send('Record:42', 0, payload(42, 12));
    send('Record:42', 16, Buffer.from('invalid'));
    send('Record:42', 16, Buffer.from([0x1f, 0x8b]));
    connection.dispose();
    send('Record:42', 16, payload(42, 0));
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ status: 0, time: 23, memory: null, score: 0 })
    );
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 12 })
    );
  });
});
