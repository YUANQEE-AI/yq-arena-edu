// Run against a fresh demo database and production bundles, never a classroom server.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createArenaServer } from '../../apps/server/dist/app.js';
import { LightweightKinematicBackend } from '../../packages/sim-engine/dist/index.js';

const staticClientDir = fileURLToPath(new URL('../../apps/client/dist/', import.meta.url));
const dataDir = await mkdtemp(path.join(os.tmpdir(), 'yq-classroom-'));
process.env.YQ_PUBLIC_DEMO_AUTOFILL = '1';
let server;
let browser;
try {
  server = await createArenaServer({ dataDir, staticClientDir });
  const base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  browser = await chromium.launch({ channel: process.env.YQ_BROWSER || 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1536, height: 920 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.stack ?? err.message));
  page.on('console', (msg) => {
    if (/\[SparkLayer\]|THREE\.WebGLProgram: Shader Error|Multiple instances of Three/.test(msg.text())) errors.push(msg.text());
  });
  const button = (name) => page.getByRole('button', { name }).last();
  const capture = async (file) => {
    const dir = process.env.YQ_TEST_SCREENSHOTS;
    if (dir) await page.screenshot({ path: path.join(dir, file), animations: 'disabled' });
  };
  const response = (name) => page.waitForResponse((r) => r.url() === base + '/api/v1/student/' + name);
  const api = async (route, payload, token) => {
    const res = await server.app.inject({
      method: payload ? 'POST' : 'GET', url: '/api/v1/' + route, payload,
      headers: token ? { authorization: 'Bearer ' + token } : {},
    });
    assert.equal(res.statusCode, 200, route);
    return res.json();
  };
  const { token } = await api('auth/login', { username: 'teacher', password: 'teacher123', role: 'teacher' });
  const teacher = (route, payload) => api(route, payload, token);

  await page.goto(base + '/pupil');
  const joined = response('join');
  await button(/直接进入演示课堂/).click();
  const { task, seat_no, session_id } = await (await joined).json();
  assert.equal(task.unit_id, 'BASE-XQ-03');
  const session = 'sessions/' + session_id;
  const replay = () => teacher(session + '/replay?seat_no=' + seat_no);
  const spark = page.waitForResponse((r) => /\/spark-(?!layer-)[\w-]+\.js$/.test(r.url()) && r.ok());
  await button('直接进入实训').click();
  await spark;
  const canvas = page.locator('.yq-sim3d-viewport canvas').first();
  assert.ok(await canvas.evaluate((el) => Boolean(el.getContext('webgl2'))), 'Expected a 3D viewport');
  if (process.env.YQ_TEST_SCREENSHOTS) {
    await page.getByText('非机动车棚', { exact: true }).first().waitFor();
    await capture('student.png');
  }
  const camera = (name) => page.getByRole('radio', { name, exact: true });
  const label = page.getByText('非机动车棚', { exact: true }).first();
  await label.waitFor();
  await camera('近看').click();
  await label.waitFor({ state: 'hidden' });
  await capture('close.png');
  await canvas.hover();
  await page.mouse.wheel(0, -120);
  await page.mouse.down();
  await page.mouse.move(1100, 350, { steps: 4 });
  await page.mouse.up();
  assert.equal(await camera('近看').getAttribute('aria-checked'), 'true');
  await camera('俯视').click();
  await label.waitFor();
  await camera('跟随').click();
  assert.equal(await camera('跟随').getAttribute('aria-checked'), 'true');
  console.log('近看模式下可缩放和旋转，返回全局视角后任务铭牌已恢复');
  await page.getByRole('radio', { name: '4×' }).click();
  const recorded = response('runs');
  await button('再运行').click();
  const { run_id } = await (await recorded).json();
  await page.getByText('7/7 已完成').first().waitFor({ timeout: 90000 });
  await capture('result.png');
  const submit = async () => {
    await button('提交作品').click();
    await button('确定提交').click();
    await page.getByText('原理巩固测验').first().waitFor();
    const saved = await replay();
    assert.equal(saved.work.status, 'submitted');
    return saved;
  };
  const saved = await submit();
  const run = saved.selected_run;
  assert.equal(run.run_id, run_id);
  assert.equal(run.speed_multiplier, 4);
  assert.equal(run.auto_score, 92);
  assert.equal(run.photos_count, 3);
  const backend = new LightweightKinematicBackend();
  backend.loadScene(saved.scene, saved.task.scene.anchors);
  const result = backend.executeProgram(saved.task, run.program, run.params, { seed: run.seed });
  assert.equal(result.outcome, 'completed');
  assert.equal(result.durationS, run.duration_s);
  assert.equal(result.autoScore, run.auto_score);
  assert.deepEqual(JSON.parse(JSON.stringify(result.events)), run.events);
  console.log('学生端运行与教师端回放一致，三次拍照，得分', result.autoScore);

  const dashboard = await teacher('sessions/active');
  const seat = dashboard.seats.find((s) => s.seat_no === seat_no);
  assert.equal(seat.status, 'submitted');
  assert.equal(seat.last_run_id, run_id);
  assert.equal(seat.student_nos.length, 2);
  const checkBadges = async (passed) => {
    for (const no of seat.student_nos) {
      const { portfolio } = await teacher('portfolios/' + encodeURIComponent(no));
      assert.equal(portfolio.earned_badges.some((b) => b.unit_id === task.unit_id), passed);
    }
  };

  // The final answer is correct locally but its first write fails. The badge must wait for a retry.
  const quiz = task.meta.lesson.quiz;
  for (const [i, item] of quiz.entries()) {
    if (i) await button(/下一题/).click();
    const last = i === quiz.length - 1;
    if (last) {
      await page.route('**/student/quiz', (route) =>
        route.fulfill({ status: 503, json: { ok: false } }), { times: 1 });
    }
    const posted = response('quiz');
    await button(item.options[item.answer_index]).click();
    assert.equal((await posted).status(), last ? 503 : 200);
  }
  await button('重试同步').waitFor();
  const badge = page.getByText('已点亮', { exact: true });
  assert.equal(await badge.count(), 0);
  await checkBadges(false);
  await capture('retry.png');
  await button('重试同步').click();
  await badge.waitFor();
  await checkBadges(true);
  await capture('badge.png');
  console.log('测验写入失败后重试成功，两位同桌的档案均已获得徽章');

  await button('举手请老师退回').click();
  await button(/已举手.*退回修改/).waitFor();
  const pendingHelp = async () => (await teacher('sessions/active')).help_queue.some((h) => h.seat_no === seat_no);
  assert.ok(await pendingHelp());
  await teacher(session + '/works/' + seat_no + '/return', { unit_id: task.unit_id });
  await button('再运行').waitFor();
  assert.equal(await pendingHelp(), false);
  assert.deepEqual(errors, []);
  const extension = await canvas.evaluateHandle((el) => el.getContext('webgl2').getExtension('WEBGL_lose_context'));
  await extension.evaluate((ext) => ext.loseContext());
  const fallback = page.getByText(/2D 俯视图/);
  await fallback.waitFor();
  assert.ok(await canvas.evaluate((el) => Boolean(el.getContext('2d'))));
  assert.equal(await page.getByRole('radiogroup', { name: '3D 视角切换' }).count(), 0);
  await capture('fallback.png');
  assert.deepEqual(errors, []);
  await extension.evaluate((ext) => ext.restoreContext());
  await fallback.waitFor({ state: 'hidden' });
  assert.ok(await canvas.evaluate((el) => Boolean(el.getContext('webgl2'))));
  await extension.dispose();
  console.log('WebGL 上下文丢失后切换到 2D，恢复后重新显示 3D 视窗');
  await submit();
  await teacher(session + '/control', { action: 'end', confirmed: true });
  assert.equal((await teacher('sessions/active')).session, null);
  await checkBadges(true);
  assert.deepEqual(errors, []);
  console.log('教师退回、学生端实时解锁、再次提交和下课归档均通过');
} finally {
  await browser?.close();
  await server?.app.close();
  server?.db.db.close();
  await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
}
