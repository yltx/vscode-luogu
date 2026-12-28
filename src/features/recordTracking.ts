import * as vscode from 'vscode';
import { fetchResult } from '@/utils/api';
import { subscribeToRecord } from '@/utils/websocket';
import type { MessageTypes } from '@w/views/record/data';

const pending = (status: number) => status === 0 || status === 1;

export function trackRecord(rid: number, panel: vscode.WebviewPanel) {
  let timer: ReturnType<typeof setTimeout>;
  let socket: vscode.Disposable | undefined;
  let stopped = false;
  let closed = false;
  let fetching = false;
  let revision = 0;
  let finalPush: MessageTypes['data'] | undefined;
  let attempts = 0;

  const listener = panel.onDidDispose(() => {
    closed = true;
    stop();
  });

  function stop() {
    stopped = true;
    clearTimeout(timer);
    socket?.dispose();
    listener.dispose();
  }

  function update(record: MessageTypes['data']) {
    panel.webview.postMessage({
      type: 'updateRecord',
      data: record
    } satisfies MessageTypes);
  }

  // 推送丢失或连接中断时，仍按原编号串行回查。终态以 HTTP 详情为准。
  async function refresh() {
    if (stopped || fetching) return;
    clearTimeout(timer);
    fetching = true;
    const version = revision;
    const result = await fetchResult(rid).catch(() => undefined);
    fetching = false;
    if (stopped) return;
    if (result?.record?.id === rid && Number.isInteger(result.record.status)) {
      const record = result.record;
      if (result.showStatus === false) record.status = -1;
      if (!pending(record.status)) {
        update(record);
        stop();
        return;
      }
      // 等待 HTTP 响应期间可能已收到更新的推送。
      if (!finalPush && version === revision) update(record);
    }
    if (finalPush) {
      // 终态推送到达前发出的请求可能仍是 Waiting，串行补取一次完整详情。
      if (version !== revision) return void refresh();
      update(finalPush);
      stop();
      return;
    }
    if (++attempts >= 12) {
      socket?.dispose();
      const action = await vscode.window.showWarningMessage(
        `暂未获取到 R${rid} 的最终评测结果。`,
        '重新查询'
      );
      stop();
      if (!closed && action === '重新查询') trackRecord(rid, panel);
      return;
    }
    timer = setTimeout(refresh, Math.min(2000 * 2 ** attempts, 15000));
  }

  timer = setTimeout(refresh, 2000);
  void subscribeToRecord(rid, record => {
    if (stopped || finalPush) return;
    revision++;
    if (pending(record.status)) update(record);
    else {
      finalPush = record;
      void refresh();
    }
  }).then(
    connection => {
      if (stopped) connection.dispose();
      else socket = connection;
    },
    () => {
      // WebSocket 不可用时保留 HTTP 回查。
    }
  );
}
