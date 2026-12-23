import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';

const child = spawn('bun', ['run', '--filter', '@yq-edu/server', 'dev'], {
  stdio: 'inherit',
  shell: isWin,
  env: {
    ...process.env,
    YQ_DATA_DIR: process.env.YQ_DATA_DIR || './data/fresh-demo',
    FRESH_INSTALL: '1',
  },
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
