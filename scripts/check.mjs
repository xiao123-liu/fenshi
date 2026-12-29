import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'sw.js',
  'data/library.json',
  'icons/icon-192.png',
  'icons/icon-512.png'
];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const target = path.join(dir, name);
    return statSync(target).isDirectory() ? walk(target) : [target];
  });
}

const missing = required.filter((file) => !existsSync(path.join(root, file)));
if (missing.length) {
  console.error(`缺少交付文件: ${missing.join(', ')}`);
  process.exit(1);
}

const scripts = walk(root)
  .filter((file) => file.endsWith('.mjs') || file.endsWith('.js'))
  .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`));

for (const file of scripts) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
const library = JSON.parse(readFileSync(path.join(root, 'data/library.json'), 'utf8'));
if (!manifest.name || manifest.display !== 'standalone') throw new Error('PWA manifest 不完整');
if (!Array.isArray(library.episodes) || library.episodes.length < 2) {
  throw new Error('真实行情库为空或不完整');
}

console.log(`构建检查通过：${scripts.length} 个脚本语法有效，${library.episodes.length} 个真实行情训练集，PWA 文件齐全。`);
