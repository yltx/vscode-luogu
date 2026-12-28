import { gunzipSync } from 'zlib';
import WebSocket from 'ws';
import type { MessageTypes } from '@w/views/record/data';
import { cookieString } from './workspaceUtils';

export const WEBSOCKET_URL = 'wss://ws2.luogu.com.cn/ws';

// ws2 帧由频道名的字节数、频道名、事件类型和可选的消息体组成。
const Welcome = 0x01;
const Message = 0x10;
const Heartbeat = 0xc0;

function heartbeat(channel: string) {
  const name = Buffer.from(channel);
  return Buffer.concat([
    Buffer.from([name.length]),
    name,
    Buffer.from([Heartbeat])
  ]);
}

export async function subscribeToRecord(
  rid: number,
  onUpdate: (record: MessageTypes['data']) => void
) {
  const cookie = await globalThis.luogu.authProvider.cookie();
  if (!cookie.uid) throw new Error('未登录');
  const channel = `Record:${rid}`;
  const ws = new WebSocket(WEBSOCKET_URL, {
    headers: { cookie: cookieString(cookie) },
    handshakeTimeout: 6000
  });
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(timer);
    ws.close();
  };
  const keepAlive = () => {
    if (disposed || ws.readyState !== WebSocket.OPEN) return;
    ws.send(heartbeat(channel));
    ws.send(heartbeat(''));
  };
  ws.on('open', () => {
    if (disposed) return;
    keepAlive();
    timer = setInterval(keepAlive, 20000);
  });
  ws.on('error', dispose);
  ws.on('close', dispose);
  ws.on('message', (frame, binary) => {
    if (disposed || !binary || !Buffer.isBuffer(frame)) return;
    const end = 1 + frame[0];
    if (frame.length < end + 1 || frame.toString('utf8', 1, end) !== channel)
      return;
    if (frame[end] !== Welcome && frame[end] !== Message) return;
    const payload = frame.subarray(end + 1);
    let record;
    try {
      const json =
        payload[0] === 0x1f && payload[1] === 0x8b
          ? gunzipSync(payload, { maxOutputLength: 8 * 1024 * 1024 })
          : payload;
      record = JSON.parse(json.toString('utf8'))?.record;
    } catch {
      // 无效消息留给记录页的 HTTP 刷新处理。
      return;
    }
    if (
      record?.id !== rid ||
      !Number.isInteger(record.status) ||
      !record.detail
    )
      return;
    onUpdate({
      ...record,
      memory: record.memory == null ? null : Number(record.memory),
      time: record.time == null ? null : Number(record.time),
      score: record.score == null ? null : Number(record.score)
    });
  });
  return { dispose };
}
