import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const staticClientDir = fileURLToPath(new URL('../../apps/client/dist/', import.meta.url));
const rustDir = fileURLToPath(new URL('../../apps/desktop-tauri/target/debug/', import.meta.url));

// Always own the server and its database. Never accept a URL or attach to an existing classroom.
export async function startTestSchool() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yq-classroom-'));
  let node;
  let rust;
  const close = async () => {
    if (rust?.pid && rust.exitCode === null && rust.signalCode === null) {
      const exit = once(rust, 'exit');
      rust.kill();
      await exit;
    }
    await node?.app.close();
    node?.db.db.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  };
  try {
    let base;
    if (process.argv.includes('--rust')) {
      const binary = path.join(rustDir, process.platform === 'win32' ? 'yq-server.exe' : 'yq-server');
      rust = spawn(binary, [], {
        env: { ...process.env, HOST: '127.0.0.1', PORT: '0', YQ_MODE: 'demo', YQ_FRESH: '0',
          YQ_DISABLE_CLOUD_TIMER: '1', YQ_DISABLE_UDP: '1', YQ_PUBLIC_DEMO_AUTOFILL: '1',
          YQ_DATA_DIR: dataDir, YQ_BACKUP_DIR: path.join(dataDir, 'backups'), YQ_STATIC_CLIENT_DIR: staticClientDir },
        stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
      });
      base = await new Promise((resolve, reject) => {
        let output = '';
        const timer = setTimeout(() => reject(new Error('Rust school server startup timed out')), 25000);
        rust.once('error', (err) => { clearTimeout(timer); reject(err); });
        rust.once('exit', () => { clearTimeout(timer); reject(new Error('Rust school server stopped')); });
        rust.stdout.on('data', (chunk) => {
          output += String(chunk);
          const match = /YQ_SERVER_LISTENING=(http:\/\/127\.0\.0\.1:\d+)\s/.exec(output);
          if (!match) return;
          clearTimeout(timer);
          resolve(match[1]);
        });
      });
    } else {
      process.env.YQ_PUBLIC_DEMO_AUTOFILL = '1';
      const { createArenaServer } = await import('../../apps/server/dist/app.js');
      node = await createArenaServer({ dataDir, staticClientDir });
      base = await node.app.listen({ host: '127.0.0.1', port: 0 });
    }
    const api = async (route, payload, token) => {
      const result = await fetch(base + '/api/v1/' + route, {
        method: payload === undefined ? 'GET' : 'POST',
        headers: {
          ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      assert.equal(result.status, 200, route);
      return result.json();
    };
    return { base, api, close };
  } catch (err) {
    await close();
    throw err;
  }
}
