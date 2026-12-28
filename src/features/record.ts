import * as vscode from 'vscode';
import {
  downloadTestcase,
  fetchRecords,
  fetchResult,
  queryDownloadableTestcase
} from '@/utils/api';
import { getReactWebviewHtml } from '@/utils/html';
import { trackRecord } from './recordTracking';
import {
  processAxiosError,
  getWebviewViewColumn
} from '@/utils/workspaceUtils';
import { RecordData } from 'luogu-api';
import { getLatestRecordId } from './recordList';
import useWebviewResponseHandle from '@/utils/webviewResponse';
import { saveDownloadedTestcase } from './recordTestcaseDownload';

async function record(record: RecordData) {
  const panel = vscode.window.createWebviewPanel(
    'luogu.recordPanel',
    `R${record.record.id} 记录详情`,
    getWebviewViewColumn(),
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.file(globalThis.distPath)],
      enableCommandUris: [
        'luogu.searchProblem',
        'luogu.openUntitledTextDocument'
      ]
    }
  );
  let trackingStarted = false;
  useWebviewResponseHandle(panel.webview, {
    RecordReady: () => {
      if (trackingStarted) return;
      trackingStarted = true;
      if (record.record.status === 0 || record.record.status === 1)
        trackRecord(record.record.id, panel);
    },
    QueryDownloadableTestcase: () =>
      queryDownloadableTestcase(record.record.id),
    DownloadTestcase: async ({ testcaseId }) => {
      const downloadable = await queryDownloadableTestcase(record.record.id);
      if (downloadable !== testcaseId)
        throw new Error('该测试点已不可下载，请刷新记录后重试');
      const testcase = await downloadTestcase(record.record.id, testcaseId);
      return saveDownloadedTestcase(record.record.id, testcaseId, testcase);
    }
  });
  panel.webview.html = getReactWebviewHtml(panel.webview, 'webview-record.js', {
    'lentille-context': record satisfies RecordData
  });
}

export default function registerRecord(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('luogu.record', rid => {
      if (typeof rid !== 'number') throw new TypeError('rid must be a number');
      fetchResult(rid)
        .then(record => {
          if (record && record.showStatus === false && record.record)
            record.record.status = -1;
          return record;
        })
        .then(record, processAxiosError('获取记录'));
    }),
    vscode.commands.registerCommand('luogu.lastRecord', async () => {
      const records = await fetchRecords().catch(
        processAxiosError('获取上次提交记录')
      );
      if (records === undefined) return;
      const rid = getLatestRecordId(records.result);
      if (rid === undefined) {
        vscode.window.showInformationMessage('暂无提交记录');
        return false;
      }
      await vscode.commands.executeCommand('luogu.record', rid);
      return true;
    })
  );
}
