import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isWin = process.platform === 'win32';
const homeDir = process.env.USERPROFILE || process.env.HOME || os.homedir();
const bunBin = path.join(homeDir, '.bun', 'bin');
const envPath = fs.existsSync(bunBin)
  ? `${bunBin}${path.delimiter}${process.env.PATH || ''}`
  : process.env.PATH || '';

const child = spawn('bun', ['run', '--filter', '@yq-edu/server', 'dev'], {
  stdio: 'inherit',
  shell: isWin,
  env: {
    ...process.env,
    PATH: envPath,
    YQ_DATA_DIR: process.env.YQ_DATA_DIR || './data/fresh-demo',
    FRESH_INSTALL: '1',
  },
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
