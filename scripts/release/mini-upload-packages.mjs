// 换了 mini_upload/package.json 里的版本后运行：重新列出微信上传工具的全部文件包和校验值。
// 服务器第一次上传小程序时照这份清单下载，内容不同就停止。只列 64 位 Linux 服务器要用的。
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = new URL('../../services/platform-api/src/yhcpower_platform/mini_upload/', import.meta.url);
const work = mkdtempSync(join(tmpdir(), 'mini-upload-')), registry = 'https://registry.npmjs.org/';
try {
  copyFileSync(new URL('package.json', folder), join(work, 'package.json'));
  execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--registry', registry], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] });
  const { packages } = JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8'));
  const lines = Object.entries(packages).filter(([path, value]) => path && (!value.optional || path === 'node_modules/@swc/core-linux-x64-gnu')).map(([path, value]) => {
    if (!value.integrity?.startsWith('sha512-') || !value.resolved?.startsWith(registry)) throw new Error(`${path} 没有校验值`);
    return [path, value.resolved.slice(registry.length), value.integrity.slice(7)].join('\t');
  });
  writeFileSync(new URL('packages.txt', folder), lines.join('\n') + '\n');
  console.log(`${lines.length} 个文件包`);
} finally { rmSync(work, { recursive: true, force: true }); }
