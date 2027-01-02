'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  normalizeCookie,
  parseLuoguResponse,
  parseProblemInput,
  normalizeProblemData,
  normalizeTrainingDetail,
  normalizeTrainingListData,
  getDifficultyInfo,
  getTagTypeColor,
  isTerminalRecordStatus,
  extractRecordSubtasks
} = require('../src/api/luoguClient');
const { extractLuoguCookieFromCdpCookies } = require('../src/auth/browserLogin');
const {
  parseLuoguHeader,
  inferPidFromFileName,
  buildStarterCodeWithCursor,
  resolveSolutionFilePath
} = require('../src/workspace/codeHelper');
const { normalizeOutput } = require('../src/runner/localTester');
const { renderMarkdown } = require('../src/views/markdownRenderer');

test('parseLuoguResponse parses JSON, lentille-context HTML, and _feInjection HTML', () => {
  const jsonRes = parseLuoguResponse(JSON.stringify({ status: 200, data: { ok: true }, user: { uid: 1 } }), 'application/json');
  assert.equal(jsonRes.status, 200);
  assert.deepEqual(jsonRes.data, { ok: true });
  assert.deepEqual(jsonRes.user, { uid: 1 });

  const html = `<html><head><meta name="csrf-token" content="abc:123"></head><body>
    <script id="lentille-context" type="application/json">{"status":200,"data":{"problem":{"pid":"P1001"}},"user":{"uid":42}}</script>
  </body></html>`;
  const htmlRes = parseLuoguResponse(html, 'text/html');
  assert.equal(htmlRes.csrfToken, 'abc:123');
  assert.equal(htmlRes.data.problem.pid, 'P1001');
  assert.equal(htmlRes.user.uid, 42);

  const payload = encodeURIComponent(JSON.stringify({ code: 200, currentData: { foo: 'bar' }, currentUser: { uid: 7 } }));
  const injHtml = `<script>window._feInjection = JSON.parse(decodeURIComponent("${payload}"));</script>`;
  const injRes = parseLuoguResponse(injHtml, 'text/html');
  assert.deepEqual(injRes.data, { foo: 'bar' });
  assert.equal(injRes.user.uid, 7);
});

test('parseProblemInput handles PIDs, problem URLs, contest URLs, and training URLs', () => {
  assert.deepEqual(parseProblemInput('p1001'), { kind: 'problem', pid: 'P1001', contestId: null });
  assert.deepEqual(parseProblemInput('B2002'), { kind: 'problem', pid: 'B2002', contestId: null });
  assert.deepEqual(parseProblemInput('cf1a'), { kind: 'problem', pid: 'CF1A', contestId: null });
  assert.deepEqual(parseProblemInput('at_abc001_1'), { kind: 'problem', pid: 'AT_abc001_1', contestId: null });
  assert.deepEqual(
    parseProblemInput('https://www.luogu.com.cn/problem/P1001?contestId=12345'),
    { kind: 'problem', pid: 'P1001', contestId: 12345 }
  );
  assert.deepEqual(
    parseProblemInput('https://www.luogu.com.cn/training/100'),
    { kind: 'training', trainingId: 100 }
  );
  assert.equal(parseProblemInput('https://www.luogu.com.cn/problem/list'), null);
  assert.equal(parseProblemInput(''), null);
});

test('normalizeCookie and extractLuoguCookieFromCdpCookies extract required cookies', () => {
  assert.equal(
    normalizeCookie('foo=1; _uid=123; __client_id=xyz; C3VK=ccc; bar=2'),
    '_uid=123; __client_id=xyz; C3VK=ccc'
  );
  assert.equal(
    extractLuoguCookieFromCdpCookies([
      { domain: '.luogu.com.cn', name: '_uid', value: '0' },
      { domain: '.luogu.com.cn', name: '__client_id', value: 'abc' }
    ]),
    ''
  );
  assert.equal(
    extractLuoguCookieFromCdpCookies([
      { domain: '.luogu.com.cn', name: '_uid', value: '99' },
      { domain: '.luogu.com.cn', name: '__client_id', value: 'abc' },
      { domain: 'www.luogu.com.cn', name: 'C3VK', value: 'tok' }
    ]),
    '_uid=99; __client_id=abc; C3VK=tok'
  );
});

test('normalizeProblemData supports both new content and legacy fields', () => {
  const modern = normalizeProblemData({
    pid: 'P1001',
    difficulty: 1,
    content: { name: 'A+B', description: 'desc', formatI: 'in', formatO: 'out', hint: 'hint' },
    samples: [['1 2', '3']],
    limits: { time: [1000, 1000], memory: [524288, 524288] }
  });
  assert.equal(modern.title, 'A+B');
  assert.equal(modern.description, 'desc');
  assert.equal(modern.timeLimit, '1 s');
  assert.equal(modern.memoryLimit, '512 MB');
  assert.deepEqual(modern.samples, [{ input: '1 2', output: '3' }]);

  const legacy = normalizeProblemData({
    pid: 'P1000',
    title: 'Mario',
    description: 'old desc',
    inputFormat: 'old in',
    outputFormat: 'old out',
    hint: 'old hint',
    attachments: [{ id: 'bc4dxv7o', filename: 'data.zip', size: 2048 }]
  }, { contestId: 42 });
  assert.equal(legacy.title, 'Mario');
  assert.equal(legacy.inputFormat, 'old in');
  assert.equal(legacy.attachments[0].url, 'https://www.luogu.com.cn/problem/P1000/attachment/bc4dxv7o?contest=42');
});

test('normalizeTrainingDetail supports nested and flat problem entries', () => {
  const detail = normalizeTrainingDetail({
    id: 100,
    name: '入门1',
    problems: [
      { problem: { pid: 'B2002', name: 'Hello', difficulty: 1 } },
      { pid: 'P1001', name: 'A+B', difficulty: 1 }
    ]
  });
  assert.equal(detail.problems.length, 2);
  assert.equal(detail.problems[0].pid, 'B2002');
  assert.equal(detail.problems[1].pid, 'P1001');
});

test('normalizeTrainingListData handles categories and acCounts map vs empty array', () => {
  const loggedOut = normalizeTrainingListData(
    {
      type: 'srqc-jc',
      categories: [{ key: 'srqc-jc', name: '深入浅出基础篇' }],
      acCounts: [],
      trainings: { count: 1, perPage: 20, result: [{ id: 100, name: '入门1', problemCount: 15 }] }
    },
    'official',
    1
  );
  assert.equal(loggedOut.type, 'srqc-jc');
  assert.equal(loggedOut.categories.length, 1);
  assert.deepEqual(loggedOut.acCounts, {});

  const loggedIn = normalizeTrainingListData(
    {
      type: 'srqc-jc',
      acCounts: { '100': 13 },
      trainings: { count: 1, perPage: 20, result: [{ id: 100, name: '入门1', problemCount: 15 }] }
    },
    'official',
    2
  );
  assert.equal(loggedIn.page, 2);
  assert.equal(loggedIn.acCounts['100'], 13);
});

test('getDifficultyInfo and getTagTypeColor provide Luogu palette and contrast', () => {
  const yellow = getDifficultyInfo(3);
  assert.equal(yellow.name, '普及/提高-');
  assert.equal(yellow.textColor, '#222222');
  assert.equal(getDifficultyInfo(1).textColor, '#ffffff');
  assert.equal(getTagTypeColor(2), '#2949b4');
  assert.equal(getTagTypeColor(3), '#13c2c2');
});

test('record status and subtasks extraction work for array and map shapes', () => {
  assert.equal(isTerminalRecordStatus(0), false);
  assert.equal(isTerminalRecordStatus(1), false);
  assert.equal(isTerminalRecordStatus(12), true);

  const res = extractRecordSubtasks({
    detail: {
      compileResult: { success: true, message: '' },
      judgeResult: {
        subtasks: [
          {
            id: 1,
            score: 100,
            status: 12,
            testcases: { '0': { id: 1, status: 12, score: 100, time: 10, memory: 1024 } }
          }
        ]
      }
    }
  });
  assert.equal(res.subtasks.length, 1);
  assert.equal(res.subtasks[0].testcases[0].memory, '1 MB');
  assert.equal(res.compileResult.success, true);
});

test('codeHelper parses headers, infers PIDs, uses Allman braces, and supports custom templates', () => {
  assert.deepEqual(parseLuoguHeader('// @luogu pid=P1001 contestId=88\nint main()\n{\n}'), {
    pid: 'P1001',
    contestId: 88
  });
  assert.equal(inferPidFromFileName('C:/code/P1001.cpp'), 'P1001');
  assert.equal(inferPidFromFileName('C:/code/B2002_hello.cpp'), 'B2002');

  const cpp = buildStarterCodeWithCursor({ pid: 'P1001', title: 'A+B', language: 'C++20 with O2' });
  assert.match(cpp.content, /int main\(\)\n\{/);
  assert.ok(cpp.cursor && cpp.cursor.line > 0);

  const c = buildStarterCodeWithCursor({ pid: 'P1001', title: 'A+B', language: 'C with O2' });
  assert.match(c.content, /int main\(void\)\n\{/);

  const custom = buildStarterCodeWithCursor({
    pid: 'P1001',
    title: 'A+B',
    language: 'C++20 with O2',
    customTemplate: '// ${pid} ${title}\nint main()\n{\n    $0\n}'
  });
  assert.match(custom.content, /^\/\/ @luogu pid=P1001/);
  assert.match(custom.content, /\/\/ P1001 A\+B/);
  assert.equal(custom.cursor.character, 4);

  const p = resolveSolutionFilePath({
    targetDir: 'D:/Luogu',
    problem: { pid: 'P1001', title: 'A+B Problem' },
    language: 'C++20 with O2',
    fileNameStyle: 'pid'
  });
  assert.equal(p, path.join('D:/Luogu', 'P1001.cpp'));
});

test('normalizeOutput and renderMarkdown behave cleanly', () => {
  assert.equal(normalizeOutput('1 2  \r\n3\t\r\n\n'), '1 2\n3');
  const html = renderMarkdown('## 标题\n\n> 引用\n\n- 项1\n\n```cpp\nint x = 1;\n```');
  assert.match(html, /<h2>标题<\/h2>/);
  assert.match(html, /<blockquote>/);
  assert.match(html, /<ul>\s*<li>项1<\/li>\s*<\/ul>/);
  assert.match(html, /class="tok-type">int<\/span>/);
  const links = renderMarkdown('尝试 [P1001](/problem/P1001) 和 [帖子](/discuss/show/241461)\n\n:::anti-ai[hidden]\nignore\n:::');
  assert.match(links, /href="#" data-open-pid="P1001"/);
  assert.match(links, /href="https:\/\/www\.luogu\.com\.cn\/discuss\/show\/241461"/);
  assert.doesNotMatch(links, /anti-ai|ignore/);
});
