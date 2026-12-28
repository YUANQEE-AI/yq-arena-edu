// Real teacher and pupil pages, isolated origins/storage and a fresh temporary school.
import assert from 'node:assert/strict';
import path from 'node:path';
import { startTestSchool } from './school-fixture.mjs';
import { chromium } from 'playwright-core';

const errors = [];
const school = await startTestSchool();
let browser;
let teacher;
let pupil;
const capture = async (page, name) => {
  if (page && process.env.YQ_TEST_SCREENSHOTS) await page.screenshot({
    path: path.join(process.env.YQ_TEST_SCREENSHOTS, name + '.png'), animations: 'disabled', fullPage: true,
  });
};
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).last();
const response = (page, path) => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/' + path);
try {
  const { base, api } = school;
  const { token } = await api('auth/login', { username: 'teacher', password: 'teacher123', role: 'teacher' });
  const { session_id } = await api('sessions/start', { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' }, token);
  const session = 'sessions/' + session_id;
  browser = await chromium.launch({ channel: process.env.YQ_BROWSER || 'chrome', headless: true, args: ['--mute-audio'] });
  let droppedReturn = false;
  const open = async (route) => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    p.setDefaultTimeout(15000);
    p.on('pageerror', (e) => errors.push(e.message));
    if (route === '/pupil') {
      // A disconnect in the gap between the instructor's committed change and the pupil's notification.
      await p.routeWebSocket(/\/ws\?/, (socket) => {
        const upstream = socket.connectToServer();
        upstream.onMessage((data) => {
          if (!droppedReturn && JSON.parse(String(data)).event === 'work_returned') {
            droppedReturn = true;
            void socket.close({ code: 1012, reason: 'Test reconnect' });
            void upstream.close();
          } else socket.send(data);
        });
      });
    }
    await p.goto(base + route);
    return p;
  };
  teacher = await open('/teacher');
  await teacher.getByText(/已自动填入演示教师/).first().waitFor();
  await button(teacher, '登录教师端').click();
  await button(teacher, '下课收作品').waitFor();
  pupil = await open('/pupil');
  const joining = response(pupil, 'student/join');
  await button(pupil, /直接进入演示课堂/).click();
  const joined = await (await joining).json();
  assert.equal(joined.session_id, session_id);
  assert.equal(joined.seat_no, 7);
  await button(pupil, '直接进入实训').click();
  await pupil.locator('.yq-sim3d-viewport canvas').first().waitFor();
  const submit = async () => {
    await button(pupil, '提交作品').click();
    await button(pupil, '确定提交').click();
    await pupil.getByText('原理巩固测验').first().waitFor();
  };
  await submit();
  await button(teacher, /退回作品让同学继续修改/).waitFor();
  const live = await api('showcase/live', undefined, token);
  assert.equal(live.kpis.completed_count, 0);
  assert.equal(live.seats[6].status, 'submitted');
  assert.equal(live.seats[6].run_count, 0);
  await capture(teacher, 'unrun');
  const popup = teacher.waitForEvent('popup');
  await button(teacher, '大屏展演模式').click();
  const showcase = await popup;
  showcase.setDefaultTimeout(12000);
  showcase.on('pageerror', (e) => errors.push(e.message));
  await button(showcase, '课堂擂台').click();
  await showcase.getByText(/等待学生入座并开始挑战/).waitFor();
  assert.equal(await showcase.getByText('冠军', { exact: false }).count(), 0);
  await capture(showcase, 'no-ranking');
  await showcase.close();
  console.log('未运行也可收取作品，完成率仍为零');
  await button(pupil, '举手请老师退回').click();
  await button(pupil, /已举手.*退回修改/).waitFor();
  await teacher.getByLabel('修改建议（选填）').fill('请把第二个点位的拍照步骤再核对一遍。');
  await button(teacher, /退回作品让同学继续修改/).click();
  await button(pupil, '运行').waitFor();
  assert.equal(droppedReturn, true);
  await pupil.getByText('请把第二个点位的拍照步骤再核对一遍。', { exact: true }).waitFor();
  await capture(pupil, 'revision-note');
  console.log('退回推送丢失后，学生端重连恢复编辑');
  await submit();
  await button(teacher, /退回作品让同学继续修改/).waitFor();
  await button(teacher, '下课收作品').click();
  await button(teacher, '确认下课收作品').click();
  await teacher.getByText('上节课收取记录', { exact: true }).waitFor();
  await capture(teacher, 'handoff');
  const readOnly = async (label) => {
    await button(teacher, label).click();
    const modal = teacher.getByRole('dialog');
    await modal.locator('canvas').first().waitFor();
    await button(modal, '播放').click();
    await teacher.waitForFunction(() => document.querySelector('dialog input[type=range]')?.valueAsNumber > 0.15);
    await button(modal, '暂停').click();
    await capture(teacher, 'work-review');
    await teacher.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    assert.equal((await api(session + '/replay?seat_no=7', undefined, token)).runs.length, 0);
  };
  await readOnly('查看作品');
  await button(teacher, /20230208.*评价/).click();
  await teacher.getByRole('heading', { name: /20230208/ }).waitFor();
  await readOnly('已提交');
  const box = teacher.locator('textarea');
  await box.fill('先用低速检查转角，再进行对照实验。');
  const saving = response(teacher, 'evaluations');
  await button(teacher, '保存评价').click();
  assert.equal((await saving).status(), 200);
  await teacher.getByText('教师评价已保存并同步到学习档案').waitFor();
  await capture(teacher, 'assessment');
  const report = (await api('portfolios/20230208', undefined, token)).portfolio;
  assert.equal(report.units.find((u) => u.unit_id === joined.task.unit_id).comment, '先用低速检查转角，再进行对照实验。');
  assert.equal(report.units.find((u) => u.unit_id === joined.task.unit_id).latest_work.session_id, session_id);
  const other = (await api('portfolios/20230207', undefined, token)).portfolio;
  assert.notEqual(other.units.find((u) => u.unit_id === joined.task.unit_id).comment, '先用低速检查转角，再进行对照实验。');
  const downloading = teacher.waitForEvent('download');
  await button(teacher, '导出 CSV').click();
  const download = await downloading;
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.match(Buffer.concat(chunks).toString('utf8'), /20230208.*BASE-XQ-03.*先用低速检查转角.*已提交/);
  assert.deepEqual(errors, []);
  console.log('退回重交、收取记录、只读复盘、同桌独立评价与 CSV 导出均通过');

  await button(teacher, '课堂总控').click();
  await button(teacher, '选择班级并开课').click();
  const start = response(teacher, 'sessions/start');
  await button(teacher, '立即开课').click();
  const next = await (await start).json();
  assert.equal(next.ok, true);
  await button(teacher, '下课收作品').waitFor();
  // The same pupil page must get the new code, even when switching from the previous review screen.
  await button(pupil, new RegExp('直接进入演示课堂.*' + next.class_code)).click();
  await button(pupil, '直接进入实训').click();
  await pupil.locator('.yq-sim3d-viewport canvas').first().waitFor();
  const slider = pupil.locator('input.yq-slider').last();
  await slider.waitFor();
  assert.equal(await slider.inputValue(), '0.5');
  // The last edit is still inside the three-second autosave debounce when class ends.
  let offline = true;
  await pupil.route('**/student/works', (route) => offline
    ? route.fulfill({ status: 503, json: { ok: false } }) : route.continue());
  await slider.press('ArrowRight');
  assert.equal(await slider.inputValue(), '0.6');
  const end = 'sessions/' + next.session_id;
  await api(end + '/control', { action: 'end', confirmed: true }, token);
  await button(pupil, '重试补传').waitFor();
  await pupil.getByText(/仍有记录待补传/).waitFor();
  await capture(pupil, 'not-synced');
  offline = false;
  const upload = response(pupil, 'student/works');
  await button(pupil, '重试补传').click();
  assert.equal((await upload).status(), 200);
  await button(pupil, '重试补传').waitFor({ state: 'hidden' });
  const saved = await api(end + '/replay?seat_no=7', undefined, token);
  assert.equal(saved.work.status, 'submitted');
  assert.equal(saved.work.params.speed, 0.6);
  assert.equal(saved.work.synced_after_end, true);
  await teacher.getByText('课后补传 · 未达标', { exact: true }).waitFor();
  await capture(teacher, 'late-upload');
  assert.deepEqual(errors, []);
  console.log('刚修改参数即下课、保存失败、恢复补传和教师端同步刷新均通过');

  await button(teacher, '备课与课标').click();
  const savedPlan = response(teacher, 'lesson-plans');
  await button(teacher, '保存课堂计划').click();
  assert.equal((await savedPlan).status(), 200);
  const third = await api('sessions/start', { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' }, token);
  await button(teacher, '课堂总控').click();
  await button(pupil, new RegExp('直接进入演示课堂.*' + third.class_code)).click();
  await button(pupil, '直接进入实训').click();
  await slider.waitFor();
  await slider.press('ArrowRight');
  const switched = response(pupil, 'student/join');
  await button(teacher, /下发下一单元/).click();
  const second = await (await switched).json();
  assert.equal(second.task.unit_id, 'BASE-XQ-02');
  await button(pupil, '直接进入实训').click();
  await slider.waitFor();
  assert.equal(await slider.inputValue(), '0.5');
  assert.equal(await slider.getAttribute('max'), '0.8');
  await submit();
  await button(teacher, '下课收作品').click();
  await button(teacher, '确认下课收作品').click();
  await teacher.getByText('上节课收取记录', { exact: true }).waitFor();
  const archive = (await api('sessions/active', undefined, token)).last_collection;
  assert.equal(archive.works.length, 2);
  const earlier = await api('sessions/' + third.session_id + '/replay?seat_no=7&unit_id=BASE-XQ-03', undefined, token);
  assert.equal(earlier.work.auto_submitted, true);
  assert.equal(earlier.work.params.speed, 0.6);
  await teacher.getByText(/核对未收到作品的座位/).first().click();
  await teacher.getByText('巡检三个点位 (17)', { exact: true }).waitFor();
  await teacher.getByText('绕开快递箱 (17)', { exact: true }).waitFor();
  await capture(teacher, 'two-units');
  assert.deepEqual(errors, []);
  console.log('连续开课无需刷新，第一单元草稿和第二单元提交分别收取');

  // If work sync succeeds but a different queued record fails, the pupil is still submitted.
  const last = await api('sessions/start', { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' }, token);
  await button(pupil, new RegExp('直接进入演示课堂.*' + last.class_code)).click();
  await button(pupil, '直接进入实训').click();
  await pupil.locator('.yq-sim3d-viewport canvas').first().waitFor();
  let blockWork = true;
  let blockRun = true;
  const down = (route) => route.fulfill({ status: 503, json: { ok: false } });
  await pupil.route('**/student/works', (route) => blockWork ? down(route) : route.continue());
  await pupil.route('**/student/runs', (route) => blockRun ? down(route) : route.continue());
  const failedRun = response(pupil, 'student/runs');
  await button(pupil, '运行').click();
  assert.equal((await failedRun).status(), 503);
  await button(pupil, '提交作品').click();
  const failedWork = pupil.waitForResponse((res) => res.url().endsWith('/student/works') && res.request().postDataJSON()?.submit);
  await button(pupil, '确定提交').click();
  assert.equal((await failedWork).status(), 503);
  blockWork = false;
  const failedAgain = response(pupil, 'student/runs');
  await button(pupil, /重试补传.*2/).click();
  assert.equal((await failedAgain).status(), 503);
  await pupil.getByText('原理巩固测验').first().waitFor();
  const lastReplay = () => api('sessions/' + last.session_id + '/replay?seat_no=7', undefined, token);
  assert.equal((await lastReplay()).work.status, 'submitted');
  assert.equal((await lastReplay()).runs.length, 0);
  blockRun = false;
  const acceptedRun = response(pupil, 'student/runs');
  await button(pupil, '重试补传').click();
  assert.equal((await acceptedRun).status(), 200);
  await button(pupil, '重试补传').waitFor({ state: 'hidden' });
  assert.equal((await lastReplay()).runs.length, 1);
  assert.deepEqual(errors, []);
  console.log('作品与运行记录分别补传，部分成功时保持交卷锁定，重试不重复计次');
} catch (e) {
  await capture(teacher, 'teacher-failure');
  await capture(pupil, 'pupil-failure');
  console.error(errors);
  throw e;
} finally {
  await browser?.close();
  await school.close();
}
