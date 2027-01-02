'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

function swapCompilerExecutable(compilerPath, isC) {
  const hasSep = compilerPath.includes('/') || compilerPath.includes('\\');
  const base = path.basename(compilerPath);
  let swapped = base;
  if (isC && /g\+\+/i.test(base)) {
    swapped = base.replace(/g\+\+/i, 'gcc');
  } else if (!isC && /gcc/i.test(base)) {
    swapped = base.replace(/gcc/i, 'g++');
  }
  if (!hasSep) {
    return swapped;
  }
  return path.join(path.dirname(compilerPath), swapped);
}

function resolveCppCompiler(vscode, filePath) {
  const isC = path.extname(filePath).toLowerCase() === '.c';
  const lgCfg = vscode.workspace.getConfiguration('lg');
  const customPath = String(lgCfg.get('cppCompilerPath') || '').trim();
  if (customPath) {
    return swapCompilerExecutable(customPath, isC);
  }

  const cppCfg = vscode.workspace.getConfiguration('C_Cpp');
  const cppDefault = String(cppCfg.get('default.compilerPath') || '').trim();
  if (cppDefault) {
    return swapCompilerExecutable(cppDefault, isC);
  }

  return isC ? 'gcc' : 'g++';
}

function normalizeOutput(str) {
  return String(str || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

function compileSource(compiler, sourcePath, outputPath, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const ext = path.extname(sourcePath).toLowerCase();
    const args =
      ext === '.c'
        ? ['-std=c11', '-O2', sourcePath, '-o', outputPath]
        : ['-std=c++20', '-O2', sourcePath, '-o', outputPath];
    execFile(compiler, args, { timeout: timeoutMs }, (error, _stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message));
        return;
      }
      resolve();
    });
  });
}

function runCommand(command, args, input, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: err.message, exitCode: -1, timedOut: false, elapsedMs: Date.now() - start, spawnError: err });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code, timedOut, elapsedMs: Date.now() - start });
    });

    if (input !== undefined && input !== null) {
      child.stdin.write(String(input));
    }
    child.stdin.end();
  });
}

function resolvePythonCommand() {
  return new Promise((resolve) => {
    execFile('python', ['--version'], { timeout: 3000 }, (err) => {
      if (!err) {
        resolve('python');
        return;
      }
      resolve('python3');
    });
  });
}

async function runLocalTests({ vscode, outputChannel, filePath, samples, title }) {
  outputChannel.show(true);
  outputChannel.clear();
  outputChannel.appendLine(`=== 洛谷本地样例测试: ${title || path.basename(filePath)} ===`);
  outputChannel.appendLine(`源文件: ${filePath}`);

  if (!samples || samples.length === 0) {
    outputChannel.appendLine('未从题面中提取到可用样例。');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const isPython = ext === '.py';
  const isCppOrC = ext === '.cpp' || ext === '.cc' || ext === '.cxx' || ext === '.c';

  if (!isPython && !isCppOrC) {
    outputChannel.appendLine(`暂仅支持本地自动测试 C / C++ / Python 文件（当前文件: ${ext}）。`);
    return;
  }

  let runCmd;
  let runArgs = [];
  let exePath = null;

  if (isPython) {
    runCmd = await resolvePythonCommand();
    runArgs = [filePath];
    outputChannel.appendLine(`解释器: ${runCmd}`);
  } else {
    const compiler = resolveCppCompiler(vscode, filePath);
    const exeName = `lg_test_${Date.now()}${process.platform === 'win32' ? '.exe' : ''}`;
    exePath = path.join(os.tmpdir(), exeName);

    outputChannel.appendLine(`编译器: ${compiler}`);
    outputChannel.appendLine('正在编译...');

    try {
      await compileSource(compiler, filePath, exePath);
    } catch (err) {
      outputChannel.appendLine('\n[编译失败]');
      outputChannel.appendLine(err instanceof Error ? err.message : String(err));
      return;
    }

    runCmd = exePath;
    runArgs = [];
  }

  let passed = 0;
  try {
    for (let i = 0; i < samples.length; i += 1) {
      const sample = samples[i];
      const rawInput = String(sample.input || '');
      const stdinInput = rawInput.endsWith('\n') ? rawInput : `${rawInput}\n`;
      const result = await runCommand(runCmd, runArgs, stdinInput, 3000);
      const actual = normalizeOutput(result.stdout);
      const expected = normalizeOutput(sample.output);

      outputChannel.appendLine(`\n--- 样例 ${i + 1} ---`);
      if (result.timedOut) {
        outputChannel.appendLine('结果: TLE (超时 > 3000ms)');
      } else if (result.spawnError) {
        outputChannel.appendLine(`结果: 启动失败 (${result.spawnError.message})`);
      } else if (result.exitCode !== 0) {
        outputChannel.appendLine(`结果: RE (退出码 ${result.exitCode}, ${result.elapsedMs}ms)`);
        if (result.stderr) {
          outputChannel.appendLine(`stderr:\n${result.stderr.trim()}`);
        }
      } else if (actual === expected) {
        passed += 1;
        outputChannel.appendLine(`结果: PASS (${result.elapsedMs}ms)`);
      } else {
        outputChannel.appendLine(`结果: FAIL (${result.elapsedMs}ms)`);
        outputChannel.appendLine(`[期望输出]\n${expected}`);
        outputChannel.appendLine(`[实际输出]\n${actual}`);
      }
    }
    outputChannel.appendLine(`\n=== 完成: ${passed}/${samples.length} 通过 ===`);
  } finally {
    if (exePath) {
      try {
        if (fs.existsSync(exePath)) {
          fs.unlinkSync(exePath);
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

module.exports = {
  resolveCppCompiler,
  normalizeOutput,
  runLocalTests
};
