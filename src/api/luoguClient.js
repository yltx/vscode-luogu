'use strict';

const BASE_URL = 'https://www.luogu.com.cn';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DIFFICULTIES = [
  { id: 0, name: '暂无评定', color: '#bfbfbf' },
  { id: 1, name: '入门', color: '#fe4c61' },
  { id: 2, name: '普及-', color: '#f39c11' },
  { id: 3, name: '普及/提高-', color: '#ffc116' },
  { id: 4, name: '普及+/提高', color: '#52c41a' },
  { id: 5, name: '提高+/省选-', color: '#3498db' },
  { id: 6, name: '省选/NOI-', color: '#9d3dcf' },
  { id: 7, name: 'NOI/NOI+/CTS', color: '#0e1d69' }
];

const PROBLEM_TYPES = [
  { id: '', name: '全部题库' },
  { id: 'P', name: '洛谷题库' },
  { id: 'B', name: '入门与面试' },
  { id: 'CF', name: 'Codeforces' },
  { id: 'SP', name: 'SPOJ' },
  { id: 'AT', name: 'AtCoder' },
  { id: 'UVA', name: 'UVA' }
];

const LANGUAGES = {
  'C++20 with O2': { id: 27, opt2: true, ext: '.cpp', langKey: 'cpp' },
  'C++17 with O2': { id: 12, opt2: true, ext: '.cpp', langKey: 'cpp' },
  'C++14 (GCC 9) with O2': { id: 28, opt2: true, ext: '.cpp', langKey: 'cpp' },
  'C++23 with O2': { id: 34, opt2: true, ext: '.cpp', langKey: 'cpp' },
  'C++20': { id: 27, opt2: false, ext: '.cpp', langKey: 'cpp' },
  'C++17': { id: 12, opt2: false, ext: '.cpp', langKey: 'cpp' },
  'C++14': { id: 11, opt2: false, ext: '.cpp', langKey: 'cpp' },
  'C with O2': { id: 2, opt2: true, ext: '.c', langKey: 'c' },
  'C': { id: 2, opt2: false, ext: '.c', langKey: 'c' },
  'Python 3': { id: 7, opt2: false, ext: '.py', langKey: 'python' },
  'PyPy 3': { id: 25, opt2: false, ext: '.py', langKey: 'python' },
  'Java 21': { id: 33, opt2: false, ext: '.java', langKey: 'java' },
  'Java 8': { id: 8, opt2: false, ext: '.java', langKey: 'java' },
  'Rust with O2': { id: 15, opt2: true, ext: '.rs', langKey: 'rust' }
};

const RECORD_STATUSES = {
  0: { code: 'Waiting', label: '等待评测', color: '#14558f' },
  1: { code: 'Judging', label: '正在评测', color: '#14558f' },
  2: { code: 'CE', label: '编译错误', color: '#fadb14' },
  3: { code: 'OLE', label: '输出超限', color: '#052242' },
  4: { code: 'MLE', label: '内存超限', color: '#052242' },
  5: { code: 'TLE', label: '时间超限', color: '#052242' },
  6: { code: 'WA', label: '答案错误', color: '#e74c3c' },
  7: { code: 'RE', label: '运行错误', color: '#9d3dcf' },
  11: { code: 'UKE', label: '未知错误', color: '#0e1d69' },
  12: { code: 'AC', label: '通过', color: '#52c41a' },
  14: { code: 'Unaccepted', label: '未通过', color: '#e74c3c' }
};

const TAG_TYPE_COLORS = {
  1: '#52c41a', // 区域 Region
  2: '#2949b4', // 算法 Algorithm
  3: '#13c2c2', // 来源 Origin
  4: '#3498db', // 时间 Time
  5: '#f39c11', // 特殊题目 SpecialProblem
  6: '#7f8c8d'  // 其他 Others
};

function getTagTypeColor(typeId) {
  return TAG_TYPE_COLORS[Number(typeId)] || '#2949b4';
}

function getDifficultyInfo(difficultyId) {
  const num = Number(difficultyId);
  const found = DIFFICULTIES.find((d) => d.id === num) || DIFFICULTIES[0];
  return { ...found, textColor: found.id === 3 ? '#222222' : '#ffffff' };
}

function getRecordStatusInfo(statusId) {
  const num = Number(statusId);
  return RECORD_STATUSES[num] || { code: `S${statusId}`, label: `状态 ${statusId}`, color: '#7f7f7f' };
}

function normalizeCookie(raw) {
  const text = String(raw || '').trim();
  if (!text) {
    return '';
  }
  const clean = text.replace(/^cookie:\s*/i, '').trim();
  const pairs = new Map();
  for (const part of clean.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const eq = trimmed.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (k && v) {
      pairs.set(k, v);
    }
  }
  const keep = ['_uid', '__client_id', 'C3VK'];
  const out = [];
  for (const k of keep) {
    if (pairs.has(k)) {
      out.push(`${k}=${pairs.get(k)}`);
    }
  }
  if (out.length > 0) {
    return out.join('; ');
  }
  return clean;
}

function parseLuoguResponse(text, contentType = '') {
  const raw = String(text || '');
  const ct = String(contentType || '').toLowerCase();
  const csrfMatch = raw.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
  const csrfToken = csrfMatch ? csrfMatch[1].trim() : '';

  let parsed = null;
  if (ct.includes('json') || raw.trim().startsWith('{')) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }

  if (!parsed) {
    const lentille = raw.match(/<script\s+id=["']lentille-context["']\s+type=["']application\/json["']>([\s\S]*?)<\/script>/i);
    if (lentille) {
      try {
        parsed = JSON.parse(lentille[1]);
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed) {
    const injection = raw.match(/window\._feInjection\s*=\s*JSON\.parse\(decodeURIComponent\("([^"]+)"\)\)/);
    if (injection) {
      try {
        parsed = JSON.parse(decodeURIComponent(injection[1]));
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return { status: 0, data: null, user: null, csrfToken };
  }

  const data = parsed.data ?? parsed.currentData ?? null;
  const user = parsed.user ?? parsed.currentUser ?? null;
  const status = Number(parsed.status ?? parsed.code ?? 200);
  return { status, data, user, csrfToken };
}

function parseProblemInput(raw) {
  const text = String(raw || '').trim();
  if (!text) {
    return null;
  }

  // Training URL: https://www.luogu.com.cn/training/100
  const trainingUrl = text.match(/luogu\.com\.cn\/training\/(\d+)/i);
  if (trainingUrl) {
    return { kind: 'training', trainingId: Number(trainingUrl[1]) };
  }

  // Problem URL: https://www.luogu.com.cn/problem/P1001?contestId=123
  const probUrl = text.match(/luogu\.com\.cn\/problem\/([A-Za-z0-9_]+)(?:[?#](.*))?/i);
  if (probUrl) {
    const pid = probUrl[1];
    if (/^(list|solution|mine)$/i.test(pid)) {
      return null;
    }
    let contestId = null;
    if (probUrl[2]) {
      const cidMatch = probUrl[2].match(/(?:^|&)contestId=(\d+)/i);
      if (cidMatch) {
        contestId = Number(cidMatch[1]);
      }
    }
    return { kind: 'problem', pid, contestId };
  }

  // Raw PID: P1001, B2002, CF1A, AT_abc001_1, SP1, UVA100, U12345, T12345
  const pidMatch = text.match(/^(P\d+|B\d+|CF\d+[A-Za-z0-9_]*|AT_[A-Za-z0-9_]+|SP\d+[A-Za-z0-9_]*|UVA\d+|U\d+|T\d+)$/i);
  if (pidMatch) {
    const token = pidMatch[1];
    const normalized = /^AT_/i.test(token) ? `AT_${token.slice(3)}` : token.toUpperCase();
    return { kind: 'problem', pid: normalized, contestId: null };
  }

  return null;
}

function formatLimitRange(values, formatter) {
  if (!Array.isArray(values) || values.length === 0) {
    return '';
  }
  const nums = values.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length === 0) {
    return '';
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (min === max) {
    return formatter(min);
  }
  return `${formatter(min)} ~ ${formatter(max)}`;
}

function formatMemoryKb(kb) {
  const num = Number(kb);
  if (!Number.isFinite(num) || num <= 0) {
    return '';
  }
  if (num >= 1024 * 1024) {
    const gb = num / (1024 * 1024);
    return `${Number.isInteger(gb) ? gb : gb.toFixed(2)} GB`;
  }
  if (num >= 1024) {
    const mb = num / 1024;
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  return `${num} KB`;
}

function formatTimeMs(ms) {
  const num = Number(ms);
  if (!Number.isFinite(num) || num <= 0) {
    return '';
  }
  if (num >= 1000 && num % 1000 === 0) {
    return `${num / 1000} s`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(2)} s`;
  }
  return `${num} ms`;
}

function normalizeProblemData(rawProblem, extra = {}) {
  const p = rawProblem && typeof rawProblem === 'object' ? rawProblem : {};
  const c = p.content && typeof p.content === 'object' ? p.content : {};
  const pid = String(p.pid || extra.pid || '');
  const title = String(c.name || p.title || p.name || pid);
  const contestId = extra.contestId || null;

  const samplesRaw = Array.isArray(p.samples) ? p.samples : [];
  const samples = samplesRaw.map((s) => {
    if (Array.isArray(s)) {
      return { input: String(s[0] ?? ''), output: String(s[1] ?? '') };
    }
    return { input: String(s?.input ?? ''), output: String(s?.output ?? '') };
  });

  const timeLimit = p.limits?.time ? formatLimitRange(p.limits.time, formatTimeMs) : '';
  const memoryLimit = p.limits?.memory ? formatLimitRange(p.limits.memory, formatMemoryKb) : '';

  const tags = Array.isArray(p.tags) ? p.tags : [];
  const attachments = Array.isArray(p.attachments)
    ? p.attachments
        .filter((a) => a && (a.id || a.downloadLink))
        .map((a) => ({
          id: String(a.id || ''),
          name: String(a.filename || a.name || a.id || '附件'),
          size: Number(a.size || 0),
          url: a.downloadLink
            ? String(a.downloadLink).startsWith('http')
              ? a.downloadLink
              : `${BASE_URL}${a.downloadLink}`
            : `${BASE_URL}/problem/${encodeURIComponent(pid)}/attachment/${encodeURIComponent(a.id)}${contestId ? `?contest=${encodeURIComponent(contestId)}` : ''}`
        }))
    : [];

  const url = `${BASE_URL}/problem/${encodeURIComponent(pid)}${contestId ? `?contestId=${contestId}` : ''}`;

  return {
    pid,
    contestId,
    title,
    type: String(p.type || ''),
    difficulty: Number(p.difficulty ?? 0),
    fullScore: Number(p.fullScore ?? 100),
    tags,
    totalSubmit: Number(p.totalSubmit ?? 0),
    totalAccepted: Number(p.totalAccepted ?? 0),
    background: String(c.background ?? p.background ?? ''),
    description: String(c.description ?? p.description ?? ''),
    inputFormat: String(c.formatI ?? p.inputFormat ?? ''),
    outputFormat: String(c.formatO ?? p.outputFormat ?? ''),
    hint: String(c.hint ?? p.hint ?? ''),
    samples,
    timeLimit,
    memoryLimit,
    attachments,
    url
  };
}

function normalizeTrainingDetail(rawTraining) {
  const t = rawTraining && typeof rawTraining === 'object' ? rawTraining : {};
  const list = Array.isArray(t.problems) ? t.problems : [];
  const problems = list
    .map((item) => {
      const inner = item && item.problem && typeof item.problem === 'object' ? item.problem : item;
      if (!inner || !inner.pid) {
        return null;
      }
      return {
        pid: String(inner.pid),
        name: String(inner.name || inner.title || inner.pid),
        difficulty: Number(inner.difficulty ?? 0),
        totalSubmit: Number(inner.totalSubmit ?? 0),
        totalAccepted: Number(inner.totalAccepted ?? 0),
        type: String(inner.type || '')
      };
    })
    .filter(Boolean);

  return {
    id: Number(t.id || 0),
    name: String(t.name || t.title || `题单 ${t.id || ''}`),
    type: t.type,
    description: String(t.description || ''),
    problemCount: Number(t.problemCount ?? problems.length),
    markCount: Number(t.markCount ?? 0),
    providerName: String(t.provider?.name || ''),
    problems,
    url: `${BASE_URL}/training/${t.id || ''}`
  };
}

function isTerminalRecordStatus(status) {
  const num = Number(status);
  return Number.isFinite(num) && num !== 0 && num !== 1;
}

function extractRecordSubtasks(record) {
  const r = record && typeof record === 'object' ? record : {};
  const rawSubtasks = r.detail?.judgeResult?.subtasks;
  const subtasks = [];

  if (Array.isArray(rawSubtasks)) {
    rawSubtasks.forEach((st, idx) => {
      if (!st) {
        return;
      }
      const cases = [];
      const rawCases = st.testcases;
      if (Array.isArray(rawCases)) {
        rawCases.forEach((tc, cidx) => {
          if (tc) {
            cases.push({
              id: tc.id ?? cidx + 1,
              status: Number(tc.status ?? 0),
              score: tc.score ?? '-',
              time: tc.time !== undefined && tc.time !== null ? `${tc.time} ms` : '-',
              memory: tc.memory !== undefined && tc.memory !== null ? formatMemoryKb(tc.memory) : '-',
              description: String(tc.description || '')
            });
          }
        });
      } else if (rawCases && typeof rawCases === 'object') {
        Object.entries(rawCases).forEach(([key, tc]) => {
          if (tc) {
            cases.push({
              id: tc.id ?? key,
              status: Number(tc.status ?? 0),
              score: tc.score ?? '-',
              time: tc.time !== undefined && tc.time !== null ? `${tc.time} ms` : '-',
              memory: tc.memory !== undefined && tc.memory !== null ? formatMemoryKb(tc.memory) : '-',
              description: String(tc.description || '')
            });
          }
        });
      }
      subtasks.push({
        id: st.id ?? idx + 1,
        score: st.score ?? '-',
        status: Number(st.status ?? 0),
        time: st.time !== undefined && st.time !== null ? `${st.time} ms` : '-',
        memory: st.memory !== undefined && st.memory !== null ? formatMemoryKb(st.memory) : '-',
        testcases: cases
      });
    });
  } else if (rawSubtasks && typeof rawSubtasks === 'object') {
    Object.entries(rawSubtasks).forEach(([key, st]) => {
      if (!st) {
        return;
      }
      const cases = [];
      const rawCases = st.testcases;
      if (Array.isArray(rawCases)) {
        rawCases.forEach((tc, cidx) => {
          if (tc) {
            cases.push({
              id: tc.id ?? cidx + 1,
              status: Number(tc.status ?? 0),
              score: tc.score ?? '-',
              time: tc.time !== undefined && tc.time !== null ? `${tc.time} ms` : '-',
              memory: tc.memory !== undefined && tc.memory !== null ? formatMemoryKb(tc.memory) : '-',
              description: String(tc.description || '')
            });
          }
        });
      } else if (rawCases && typeof rawCases === 'object') {
        Object.entries(rawCases).forEach(([ckey, tc]) => {
          if (tc) {
            cases.push({
              id: tc.id ?? ckey,
              status: Number(tc.status ?? 0),
              score: tc.score ?? '-',
              time: tc.time !== undefined && tc.time !== null ? `${tc.time} ms` : '-',
              memory: tc.memory !== undefined && tc.memory !== null ? formatMemoryKb(tc.memory) : '-',
              description: String(tc.description || '')
            });
          }
        });
      }
      subtasks.push({
        id: st.id ?? key,
        score: st.score ?? '-',
        status: Number(st.status ?? 0),
        time: st.time !== undefined && st.time !== null ? `${st.time} ms` : '-',
        memory: st.memory !== undefined && st.memory !== null ? formatMemoryKb(st.memory) : '-',
        testcases: cases
      });
    });
  }

  const compileResult = r.detail?.compileResult || null;
  return {
    subtasks,
    compileResult: compileResult
      ? {
          success: Boolean(compileResult.success),
          message: String(compileResult.message || '')
        }
      : null
  };
}

function normalizeTrainingListData(data, fallbackType = 'official', fallbackPage = 1) {
  const safe = data && typeof data === 'object' ? data : {};
  const trainings = safe.trainings && typeof safe.trainings === 'object' ? safe.trainings : {};
  const rawCategories = Array.isArray(safe.categories) ? safe.categories : [];
  const rawAcCounts = safe.acCounts;
  const acCounts =
    rawAcCounts && !Array.isArray(rawAcCounts) && typeof rawAcCounts === 'object' ? rawAcCounts : {};
  return {
    count: Number(trainings.count || 0),
    perPage: Number(trainings.perPage || 20),
    result: Array.isArray(trainings.result) ? trainings.result : [],
    page: Math.max(1, Number(fallbackPage) || 1),
    type: String(safe.type || fallbackType || 'official'),
    categories: rawCategories,
    acCounts
  };
}

function isTimeoutError(err) {
  return Boolean(err && (err.name === 'TimeoutError' || err.name === 'AbortError'));
}

class LuoguClient {
  constructor(getCookie) {
    this._getCookie = typeof getCookie === 'function' ? getCookie : async () => '';
    this._tagsCache = null;
    this._csrfCache = { token: '', fetchedAt: 0 };
  }

  async _buildHeaders(extra = {}) {
    const cookie = await this._getCookie();
    const headers = {
      'User-Agent': DEFAULT_UA,
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${BASE_URL}/`,
      ...extra
    };
    if (cookie) {
      headers.Cookie = cookie;
    }
    return headers;
  }

  async _getContentOnly(pathWithQuery) {
    const url = pathWithQuery.startsWith('http') ? pathWithQuery : `${BASE_URL}${pathWithQuery}`;
    const headers = await this._buildHeaders({
      'x-lentille-request': 'content-only',
      'X-Luogu-Type': 'content-only'
    });
    let res;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    } catch (err) {
      if (isTimeoutError(err)) {
        throw new Error('请求洛谷超时，请检查网络或代理后重试。');
      }
      throw err;
    }
    const ct = res.headers.get('content-type') || '';
    const text = await res.text();
    const parsed = parseLuoguResponse(text, ct);

    if (parsed.csrfToken) {
      this._csrfCache = { token: parsed.csrfToken, fetchedAt: Date.now() };
    }

    if (res.status === 401 || parsed.status === 401) {
      const msg = parsed.data?.errorMessage || '请先登录洛谷账号。';
      const err = new Error(msg);
      err.status = 401;
      throw err;
    }
    if (!res.ok) {
      const msg = parsed.data?.errorMessage || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    if (!parsed.data) {
      throw new Error('未能解析洛谷返回的数据，可能触发了站点验证或接口格式变化。');
    }
    return parsed;
  }

  async getCurrentUser() {
    const parsed = await this._getContentOnly('/user/setting?_contentOnly=1');
    const user = parsed.user || parsed.data?.user;
    if (user && Number(user.uid) > 0) {
      return user;
    }
    return null;
  }

  async fetchCsrfToken(pagePath = '/problem/P1001') {
    const now = Date.now();
    if (this._csrfCache.token && now - this._csrfCache.fetchedAt < 5 * 60 * 1000) {
      return this._csrfCache.token;
    }
    const url = `${BASE_URL}${pagePath}`;
    const headers = await this._buildHeaders({ Accept: 'text/html,*/*' });
    let res;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    } catch (err) {
      if (isTimeoutError(err)) {
        throw new Error('请求洛谷超时，请检查网络或代理后重试。');
      }
      throw err;
    }
    const text = await res.text();
    const m = text.match(/<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i);
    if (!m) {
      throw new Error('未能获取 CSRF Token，请稍后重试或重新登录。');
    }
    this._csrfCache = { token: m[1].trim(), fetchedAt: Date.now() };
    return this._csrfCache.token;
  }

  async getTags() {
    if (this._tagsCache) {
      return this._tagsCache;
    }
    const headers = await this._buildHeaders({ Accept: 'application/json' });
    const res = await fetch(`${BASE_URL}/_lfe/tags/zh-CN`, { headers });
    if (!res.ok) {
      return [];
    }
    const data = await res.json();
    const tags = Array.isArray(data?.tags) ? data.tags : [];
    this._tagsCache = tags;
    return tags;
  }

  async getProblemList({ type = '', difficulty = '', tag = '', keyword = '', page = 1 } = {}) {
    const params = new URLSearchParams();
    params.set('page', String(Math.max(1, Number(page) || 1)));
    params.set('_contentOnly', '1');
    if (type) {
      params.set('type', String(type));
    }
    if (difficulty !== '' && difficulty !== null && difficulty !== undefined) {
      params.set('difficulty', String(difficulty));
    }
    if (tag !== '' && tag !== null && tag !== undefined) {
      params.set('tag', String(tag));
    }
    if (keyword) {
      params.set('keyword', String(keyword).trim());
    }
    const parsed = await this._getContentOnly(`/problem/list?${params.toString()}`);
    const problems = parsed.data?.problems || {};
    return {
      count: Number(problems.count || 0),
      perPage: Number(problems.perPage || 50),
      result: Array.isArray(problems.result) ? problems.result : [],
      page: Math.max(1, Number(page) || 1)
    };
  }

  async getProblemDetail(pid, contestId = null) {
    const qs = contestId ? `contestId=${encodeURIComponent(contestId)}&_contentOnly=1` : '_contentOnly=1';
    const parsed = await this._getContentOnly(`/problem/${encodeURIComponent(pid)}?${qs}`);
    if (!parsed.data?.problem) {
      throw new Error(`未找到题目 ${pid}`);
    }
    return normalizeProblemData(parsed.data.problem, { pid, contestId });
  }

  async getTrainingList({ type = 'official', keyword = '', page = 1 } = {}) {
    const params = new URLSearchParams();
    params.set('type', String(type || 'official'));
    params.set('page', String(Math.max(1, Number(page) || 1)));
    params.set('keyword', String(keyword || '').trim());
    params.set('_contentOnly', '1');
    const parsed = await this._getContentOnly(`/training/list?${params.toString()}`);
    return normalizeTrainingListData(parsed.data, type, page);
  }

  async getTrainingDetail(trainingId) {
    const parsed = await this._getContentOnly(`/training/${encodeURIComponent(trainingId)}?_contentOnly=1`);
    if (!parsed.data?.training) {
      throw new Error(`未找到题单 ${trainingId}`);
    }
    return normalizeTrainingDetail(parsed.data.training);
  }

  async getSolutions(pid, page = 1) {
    const p = Math.max(1, Number(page) || 1);
    const parsed = await this._getContentOnly(
      `/problem/solution/${encodeURIComponent(pid)}?page=${p}&_contentOnly=1`
    );
    const solutions = parsed.data?.solutions || {};
    return {
      pid: String(parsed.data?.problem?.pid || pid),
      count: Number(solutions.count || 0),
      perPage: Number(solutions.perPage || 10),
      page: p,
      acceptSolution: Boolean(parsed.data?.acceptSolution),
      result: Array.isArray(solutions.result) ? solutions.result : []
    };
  }

  async submitCode({ pid, contestId = null, code, lang, opt2 = false, captcha = '' }) {
    const token = await this.fetchCsrfToken(`/problem/${encodeURIComponent(pid)}`);
    const query = contestId ? `?contestId=${encodeURIComponent(contestId)}` : '';
    const url = `${BASE_URL}/v4.api/judge/submit/${encodeURIComponent(pid)}${query}`;
    const body = {
      code: String(code || ''),
      lang: Number(lang),
      opt2: Boolean(opt2)
    };
    if (captcha) {
      body.captcha = String(captcha);
    }

    const headers = await this._buildHeaders({
      'Content-Type': 'application/json',
      'x-csrf-token': token,
      Origin: BASE_URL,
      Referer: `${BASE_URL}/problem/${encodeURIComponent(pid)}${query}`
    });

    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000)
      });
    } catch (err) {
      if (isTimeoutError(err)) {
        throw new Error('请求洛谷超时，请检查网络或代理后重试。');
      }
      throw err;
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    const payload = json?.data ?? json ?? {};
    const rid = Number(payload?.rid);
    if (res.ok && Number.isInteger(rid) && rid > 0) {
      return { rid, requiresVerification: null };
    }

    const errMsg = String(payload?.errorMessage || json?.errorMessage || `HTTP ${res.status}`);
    const errType = String(payload?.errorType || json?.errorType || payload?.errorData?.type || '');
    if (/captcha|verify|验证|人机/i.test(errMsg) || /captcha|challenge|verify/i.test(errType)) {
      return {
        rid: null,
        requiresVerification: 'web',
        message: errMsg || '洛谷要求完成人机验证，请在网页端提交。'
      };
    }

    throw new Error(errMsg || '提交失败');
  }

  async getRecord(rid) {
    const parsed = await this._getContentOnly(`/record/${encodeURIComponent(rid)}?_contentOnly=1`);
    const record = parsed.data?.record;
    if (!record) {
      throw new Error(`未找到评测记录 #${rid}`);
    }
    return record;
  }

  async getRecentRecords(uid) {
    const parsed = await this._getContentOnly(`/record/list?user=${encodeURIComponent(uid)}&_contentOnly=1`);
    const records = parsed.data?.records;
    return Array.isArray(records?.result) ? records.result : [];
  }

  async pollRecord(rid, onUpdate, { shouldStop, maxRounds = 12 } = {}) {
    let delayMs = 2000;
    let latest = null;
    for (let round = 0; round < maxRounds; round += 1) {
      if (typeof shouldStop === 'function' && shouldStop()) {
        return latest;
      }
      await new Promise((r) => setTimeout(r, delayMs));
      if (typeof shouldStop === 'function' && shouldStop()) {
        return latest;
      }
      try {
        latest = await this.getRecord(rid);
        if (typeof onUpdate === 'function') {
          onUpdate(latest);
        }
        if (isTerminalRecordStatus(latest.status)) {
          return latest;
        }
      } catch {
        // Transient network issue during polling; retry with backoff
      }
      delayMs = Math.min(15000, Math.round(delayMs * 1.4));
    }
    return latest;
  }

  async punch() {
    const headers = await this._buildHeaders({ Accept: 'application/json' });
    const res = await fetch(`${BASE_URL}/index/ajax_punch`, { headers });
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      return { code: res.status, message: text.slice(0, 200) };
    }
  }
}

module.exports = {
  BASE_URL,
  DIFFICULTIES,
  PROBLEM_TYPES,
  LANGUAGES,
  RECORD_STATUSES,
  TAG_TYPE_COLORS,
  getTagTypeColor,
  getDifficultyInfo,
  getRecordStatusInfo,
  normalizeCookie,
  parseLuoguResponse,
  parseProblemInput,
  formatMemoryKb,
  formatTimeMs,
  normalizeProblemData,
  normalizeTrainingDetail,
  normalizeTrainingListData,
  isTerminalRecordStatus,
  extractRecordSubtasks,
  LuoguClient
};
