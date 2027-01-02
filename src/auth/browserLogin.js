'use strict';

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function findChromiumBrowser() {
  const candidates = [];

  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/microsoft-edge',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser'
    );
  }

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return p;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function extractLuoguCookieFromCdpCookies(cookies) {
  if (!Array.isArray(cookies) || cookies.length === 0) {
    return '';
  }

  let uid = '';
  let clientId = '';
  let c3vk = '';

  for (const c of cookies) {
    const domain = String(c?.domain || '').toLowerCase();
    if (domain !== 'luogu.com.cn' && !domain.endsWith('.luogu.com.cn')) {
      continue;
    }
    const name = String(c?.name || '');
    const value = String(c?.value || '');
    if (name === '_uid' && value) {
      uid = value;
    } else if (name === '__client_id' && value) {
      clientId = value;
    } else if (name === 'C3VK' && value) {
      c3vk = value;
    }
  }

  if (!clientId || !uid || Number(uid) <= 0) {
    return '';
  }

  const parts = [`_uid=${uid}`, `__client_id=${clientId}`];
  if (c3vk) {
    parts.push(`C3VK=${c3vk}`);
  }
  return parts.join('; ');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      server.close(() => {
        if (port) {
          resolve(port);
        } else {
          reject(new Error('无法分配本地调试端口。'));
        }
      });
    });
  });
}

function sendCdpCommandFallback(wsUrl, method, params = {}, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(wsUrl);
    const port = Number(parsed.port || 80);
    const host = parsed.hostname;
    const reqPath = `${parsed.pathname}${parsed.search}`;
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.createConnection({ host, port });

    let settled = false;
    let upgraded = false;
    let buffer = Buffer.alloc(0);

    const finish = (err, res) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) {
        reject(err);
      } else {
        resolve(res);
      }
    };

    const timer = setTimeout(() => finish(new Error(`CDP 请求超时: ${method}`)), timeoutMs);

    const sendFrame = (payloadText) => {
      const payload = Buffer.from(payloadText, 'utf8');
      const mask = crypto.randomBytes(4);
      let header;
      if (payload.length < 126) {
        header = Buffer.alloc(2);
        header[0] = 0x81;
        header[1] = 0x80 | payload.length;
      } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 0x80 | 126;
        header.writeUInt16BE(payload.length, 2);
      } else {
        header = Buffer.alloc(10);
        header[0] = 0x81;
        header[1] = 0x80 | 127;
        header.writeBigUInt64BE(BigInt(payload.length), 2);
      }
      const masked = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i += 1) {
        masked[i] = payload[i] ^ mask[i % 4];
      }
      socket.write(Buffer.concat([header, mask, masked]));
    };

    socket.on('error', (err) => finish(err));

    socket.on('connect', () => {
      socket.write(
        [
          `GET ${reqPath} HTTP/1.1`,
          `Host: ${host}:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          '\r\n'
        ].join('\r\n')
      );
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const idx = buffer.indexOf('\r\n\r\n');
        if (idx === -1) {
          return;
        }
        upgraded = true;
        buffer = buffer.subarray(idx + 4);
        sendFrame(JSON.stringify({ id: 1, method, params }));
      }

      while (buffer.length >= 2) {
        const opcode = buffer[0] & 0x0f;
        let len = buffer[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) {
            return;
          }
          len = buffer.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) {
            return;
          }
          len = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (buffer.length < offset + len) {
          return;
        }
        const payload = buffer.subarray(offset, offset + len);
        buffer = buffer.subarray(offset + len);
        if (opcode === 8) {
          finish(new Error('CDP 连接已关闭。'));
          return;
        }
        if (opcode === 1) {
          try {
            const msg = JSON.parse(payload.toString('utf8'));
            if (msg.id === 1) {
              if (msg.error) {
                finish(new Error(msg.error.message || JSON.stringify(msg.error)));
              } else {
                finish(null, msg.result);
              }
              return;
            }
          } catch {
            // continue reading
          }
        }
      }
    });
  });
}

function sendCdpCommand(wsUrl, method, params = {}, timeoutMs = 5000) {
  if (typeof WebSocket !== 'function') {
    return sendCdpCommandFallback(wsUrl, method, params, timeoutMs);
  }

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;

    const finish = (err, res) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (err) {
        reject(err);
      } else {
        resolve(res);
      }
    };

    const timer = setTimeout(() => finish(new Error(`CDP 请求超时: ${method}`)), timeoutMs);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.id === 1) {
          if (msg.error) {
            finish(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            finish(null, msg.result);
          }
        }
      } catch {
        // ignore
      }
    });
    ws.addEventListener('error', () => {
      finish(new Error('无法连接到浏览器调试接口。'));
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanupBrowserAndDir(proc, userDataDir) {
  try {
    if (proc && !proc.killed) {
      proc.kill();
    }
  } catch {
    // ignore
  }
  setTimeout(() => {
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }, 800);
}

async function fetchDebuggerWsUrl(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  return data.webSocketDebuggerUrl || '';
}

async function loginWithBrowser({
  loginUrl = 'https://www.luogu.com.cn/auth/login',
  validateCookie,
  cancellationToken,
  timeoutMs = 300000
} = {}) {
  const browserPath = findChromiumBrowser();
  if (!browserPath) {
    throw new Error('未检测到 Chrome 或 Edge 浏览器，请改用「手动粘贴 Cookie」方式登录。');
  }

  const port = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vscode-luogu-login-'));

  const proc = spawn(
    browserPath,
    [
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1100,760',
      loginUrl
    ],
    { stdio: 'ignore' }
  );

  let exited = false;
  proc.on('exit', () => {
    exited = true;
  });

  const cancelDisposable = cancellationToken?.onCancellationRequested?.(() => {
    cleanupBrowserAndDir(proc, userDataDir);
  });

  const deadline = Date.now() + timeoutMs;
  let wsUrl = '';
  let lastFailedCookie = '';

  try {
    while (Date.now() < deadline) {
      if (cancellationToken?.isCancellationRequested || exited) {
        return null;
      }

      if (!wsUrl) {
        try {
          wsUrl = await fetchDebuggerWsUrl(port);
        } catch {
          await delay(500);
          continue;
        }
      }

      if (wsUrl) {
        try {
          const result = await sendCdpCommand(wsUrl, 'Storage.getCookies');
          const cookieStr = extractLuoguCookieFromCdpCookies(result?.cookies || []);
          if (cookieStr && cookieStr !== lastFailedCookie) {
            if (typeof validateCookie === 'function') {
              try {
                const user = await validateCookie(cookieStr);
                if (user) {
                  return { cookie: cookieStr, user };
                }
              } catch {
                lastFailedCookie = cookieStr;
              }
            } else {
              return { cookie: cookieStr, user: null };
            }
          }
        } catch {
          // Browser may still be starting or just closed
        }
      }

      await delay(1500);
    }

    throw new Error('等待浏览器登录超时（5 分钟），请重试或改用手动粘贴 Cookie。');
  } finally {
    cancelDisposable?.dispose?.();
    cleanupBrowserAndDir(proc, userDataDir);
  }
}

module.exports = {
  findChromiumBrowser,
  extractLuoguCookieFromCdpCookies,
  loginWithBrowser
};
