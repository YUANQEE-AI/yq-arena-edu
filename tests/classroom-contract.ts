import { beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { getSceneDefinition, getUnitBundle } from '@yq-edu/curriculum';
import { LightweightKinematicBackend } from '@yq-edu/sim-engine';
import { classifySeatHeat, rankChallengeSeats } from '../apps/client/src/pages/showcase/showcase-types';
import type { TaskDescription } from '@yq-edu/shared';
import type { PortfolioData } from '../apps/client/src/pages/teacher/teacher-types';

// Exercise the same HTTP contract against both school servers. All records are in disposable demo data.
export function classroomContract(base: () => string) {
  describe('Classroom hand-in and review', () => {
    let token = '';
    const request = (route: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => fetch(base() + '/api/v1/' + route, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(!token || route.startsWith('student/') ? {} : { Authorization: 'Bearer ' + token }),
      },
    });
    async function api(route: string, body?: unknown, expected = 200) {
      const response = await request(route, body);
      const data = await response.json();
      expect(response.status, route + ' ' + (data.message ?? '')).toBe(expected);
      return data;
    }
    beforeAll(async () => {
      token = (await api('auth/login', { role: 'teacher', username: 'teacher', password: 'teacher123' })).token;
    }, 20000);
    const lesson = async (seat_no: number) => {
      const { session_id, class_code } = await api('sessions/start', { class_id: 'cls_3_2', plan_id: 'plan_xq_lesson2' });
      const joined = await api('student/join', { seat_no, class_code });
      const task: TaskDescription = joined.task;
      const unit_id = task.unit_id;
      const seat = { session_id, seat_no, unit_id, claim_token: joined.claim_token };
      const work = { ...seat, program: joined.initial_program, params: { speed: 0.5 } };
      const url = 'sessions/' + session_id;
      const control = (action: string, extra = {}) => api(url + '/control', { action, confirmed: true, ...extra });
      const replay = () => api(url + '/replay?seat_no=' + seat_no + '&unit_id=' + unit_id);
      const returnWork = (status = 200, extra = {}) => api(url + '/works/' + seat_no + '/return', { unit_id, ...extra }, status);
      return { session_id, unit_id, seat, task, work, control, replay, returnWork, class_code };
    };
    const portfolio = async (no: string): Promise<PortfolioData> => (await api('portfolios/' + no)).portfolio;

    it('counts a successful run independently of submission, deduplicates retries and replays the assigned task', async () => {
      const { work, task, control, replay, returnWork } = await lesson(3);
      const run = { ...work, seed: task.seed, duration_s: 20, auto_score: 45, outcome: 'incomplete', error_code: 'E206', run_id: 'try1' };
      await api('student/runs', run);
      await api('student/works', { ...work, submit: true });
      await api('student/runs', { ...run, run_id: 'locked', outcome: 'completed' }, 409);
      expect((await api('student/runs', run)).duplicate).toBe(true);
      const first = await api('showcase/live');
      expect(first.kpis.completed_count).toBe(0);
      expect(first.seats[2]).toMatchObject({ best_auto_score: 45, status: 'submitted' });
      expect(first.seats[3].best_auto_score).toBeNull();
      expect(first.featured_runs).toHaveLength(0);
      await returnWork();
      const success = { ...run, run_id: 'try2', duration_s: 49, outcome: 'completed', error_code: 'E200', auto_score: 92 };
      await api('student/runs', success);
      expect((await api('student/runs', success)).duplicate).toBe(true);
      await api('student/works', { ...work, submit: true });
      const live = await api('showcase/live');
      expect(live.kpis).toMatchObject({ completed_count: 1, fastest_seat_no: 3 });
      expect(live.seats[2]).toMatchObject({ best_auto_score: 92, status: 'submitted', run_count: 2 });
      await control('dispatch_unit', { unit_index: 1 });
      const previous = await replay();
      expect(previous.task.params).toEqual(task.params);
      expect(previous.task.blocks.whitelist).toEqual(task.blocks.whitelist);
      expect(previous.runs).toHaveLength(2);
      expect((await api('showcase/live')).kpis.completed_count).toBe(0);
      await returnWork(409);
    });

    it('only returns the displayed submission once, and resolves help only on a valid transition', async () => {
      const { seat, work, returnWork, control, replay, unit_id } = await lesson(6);
      const queue = async () => (await api('sessions/active')).help_queue;
      await api('student/help', { ...seat, active: true });
      await returnWork(404);
      await api('student/works', work);
      await returnWork(409);
      expect(await queue()).toHaveLength(1);
      const first = await api('student/works', { ...work, submit: true });
      await returnWork(400, { revision_note: 'x'.repeat(161) });
      expect(await queue()).toHaveLength(1);
      await returnWork(200, { expected_saved_at: first.saved_at, revision_note: ' 核对避障距离 ' });
      expect((await replay()).work.revision_note).toBe('核对避障距离');
      expect((await api('student/join', { ...seat })).work.revision_note).toBe('核对避障距离');
      expect(await queue()).toHaveLength(0);
      await returnWork(409);
      const next = await api('student/works', { ...work, params: { speed: 0.6 }, submit: true });
      expect(next.status).toBe('submitted');
      expect((await replay()).work.revision_note).toBeNull();
      await api('student/help', { ...seat, active: true });
      await returnWork(409, { expected_saved_at: first.saved_at });
      expect(await queue()).toHaveLength(1);
      await control('end');
      await returnWork(409);
      expect((await replay()).work).toMatchObject({ unit_id, status: 'submitted', params: { speed: 0.6 } });
      const log = (await portfolio('20230209')).timeline.find((e) => e.kind === 'help');
      expect(log).toMatchObject({ unit_id, outcome: 'resolved' });
    });

    it('requires a submitted work for the quiz and preserves a confirmed badge across stale answers and resubmission', async () => {
      const { seat, work, task, unit_id, returnWork, control } = await lesson(2);
      const quiz = task.meta.lesson!.quiz;
      const answers = Object.fromEntries(quiz.map((q, i) => [i, q.answer_index]));
      await api('student/quiz', { ...seat, answers }, 409);
      await api('student/works', { ...work, submit: true });
      await api('student/quiz', { ...seat, answers: { 0: quiz[0].options.length } }, 400);
      const passed = (await api('student/quiz', { ...seat, answers })).quiz_state;
      expect(passed.passed).toBe(true);
      const late = (await api('student/quiz', { ...seat, answers: { 0: quiz[0].answer_index } })).quiz_state;
      expect(late).toMatchObject({ passed: true, updated_at: passed.updated_at, answers });
      await returnWork();
      await api('student/quiz', { ...seat, answers }, 409);
      await api('student/works', { ...work, submit: true });
      await control('end');
      for (const no of ['20230202', '20230203']) {
        const pf = await portfolio(no);
        expect(pf.earned_badges?.filter((b) => b.unit_id === unit_id)).toHaveLength(1);
      }
    });

    it('keeps unrun work, collects drafts, distinguishes one offline catch-up, and exports the matching assessment', async () => {
      const { work, session_id, unit_id, control, replay } = await lesson(8);
      await api('student/works', work);
      await control('toggle_absent', { student_no: '20230201', absent: true });
      await control('end');
      const collection = async () => (await api('sessions/active')).last_collection;
      const last = await collection();
      expect(last.assigned_seats).toHaveLength(17);
      expect(last.assigned_seats).not.toContain(1);
      expect(last.units.map((unit: { unit_id: string }) => unit.unit_id)).toEqual([unit_id]);
      expect(last).toMatchObject({ session_id, class_id: 'cls_3_2', works: [
        { seat_no: 8, unit_id, auto_submitted: true, synced_after_end: false, completed: false, student_nos: ['20230210'] },
      ] });
      const summary = async () => (await portfolio('20230210')).units.find((u) => u.unit_id === unit_id);
      const collected = await summary();
      expect(collected).toMatchObject({
        run_count: 0, best_outcome: null,
        latest_work: { session_id, seat_no: 8, status: 'submitted', auto_submitted: true, synced_after_end: false },
      });
      const saved_at = new Date(Date.now() + 2000).toISOString();
      await api('student/works', { ...work, params: { speed: 0.7 }, saved_at });
      expect((await summary())?.latest_work).toMatchObject({ synced_after_end: true, saved_at });
      expect((await api('student/works', { ...work, saved_at: new Date(Date.now() + 3000).toISOString() })).skipped_stale).toBe(true);
      expect((await replay()).work.params.speed).toBe(0.7);
      expect((await collection()).works).toMatchObject([{ seat_no: 8, synced_after_end: true }]);
      const evaluation = {
        student_no: '20230210', class_id: 'cls_3_2', unit_id,
        rubric_scores: [{ item: '路线', weight: 1, grade: 'excellent' }], comment: '补测路线',
      };
      await api('evaluations', { ...evaluation, class_id: 'cls_5_1' }, 400);
      await api('evaluations', { ...evaluation, rubric_scores: [{ item: '路线', weight: -1, grade: 'excellent' }] }, 400);
      await api('evaluations', evaluation);
      expect(await summary()).toMatchObject({ teacher_grade: 'excellent', comment: '补测路线' });
      const csv = await (await request('exports/grades?class_id=cls_3_2&format=csv')).text();
      const row = csv.split(/\r?\n/).find((line) => line.includes('20230210') && line.includes(unit_id));
      expect(row).toContain('课后补传');
      expect(row).toContain('补测路线');
      const printable = await (await request('exports/portfolio/20230210')).text();
      expect(printable).toContain('课后补传');
      expect(printable).toContain('补测路线');

      const Excel = createRequire(new URL('../apps/server/package.json', import.meta.url))('exceljs');
      const book = new Excel.Workbook();
      await book.xlsx.load(await (await request('exports/grades?class_id=cls_3_2&format=xlsx')).arrayBuffer());
      const data = book.worksheets[0].getSheetValues() as (string[] | undefined)[];
      const exported = data.find((cells) => cells?.includes('20230210') && cells.includes(unit_id));
      expect(exported).toEqual(expect.arrayContaining(['课后补传', '补测路线']));
    });

    it('keeps pre-end offline work with the actual participants even after reseating', async () => {
      const { work, task, control, replay, session_id } = await lesson(12);
      const before = await api('classes/cls_3_2/roster');
      const map = before.seat_map;
      const changed = { ...map, 12: map[13], 13: map[12] };
      const saveSeats = (seat_map: object) => request('classes/cls_3_2/seating', { seat_map }, 'PUT');
      const timestamp = new Date().toISOString();
      await control('end');
      try {
        expect((await saveSeats(changed)).status).toBe(200);
        await api('student/works', { ...work, saved_at: timestamp, submit: true });
        const run = { ...work, seed: task.seed, duration_s: 36, outcome: 'incomplete', auto_score: 43, error_code: 'E206' };
        await api('student/runs', { ...run, started_at: timestamp });
        await api('student/runs', { ...run, started_at: new Date(Date.now() + 300000).toISOString() }, 409);
        const result = await replay();
        expect(result.work.student_nos).toEqual(map[12]);
        expect(result.selected_run.student_nos).toEqual(map[12]);
        expect((await portfolio(map[12][0])).units.some((unit) => unit.latest_work?.session_id === session_id)).toBe(true);
        expect((await portfolio(map[13][0])).units.some((unit) => unit.latest_work?.session_id === session_id)).toBe(false);
      } finally {
        await saveSeats(map);
      }
    });

    it('validates lesson settings before opening a classroom and reuses the exact settings after a plan edit', async () => {
      const class_id = 'cls_3_2';
      const unit = { unit_id: 'BASE-XQ-03', level: 2, allowed_blocks: ['start_task', 'goto', 'photo'], open_params: ['speed'] };
      const payload = { class_id, title: '参数与计划核对' };
      await api('lesson-plans', { ...payload, units: [unit, unit] }, 400);
      await api('lesson-plans', { ...payload, units: [{ ...unit, open_params: ['unknown'] }] }, 400);
      await api('lesson-plans', { ...payload, units: [{ ...unit, level: 5 }] }, 400);
      const { plan_id } = await api('lesson-plans', { ...payload, units: [unit] });
      const { session_id, class_code } = await api('sessions/start', { class_id, plan_id });
      const pupil = await api('student/join', { class_code, seat_no: 4 });
      const params = pupil.task.params;
      expect(params).toMatchObject([{ name: 'speed', block: 'goto', default: 0.5, min: 0.2, max: 1 }]);
      const invalid = { ...params[0], min: 0.6, default: 0.5 };
      await api('lesson-plans', { ...payload, plan_id, units: [{ ...unit, open_params: [invalid] }] }, 400);
      await api('lesson-plans', { ...payload, plan_id, units: [{ ...unit, open_params: [] }] });
      const playback = await api('sessions/' + session_id + '/replay?seat_no=4');
      expect(playback.task.params).toEqual(params);
      expect(playback.task.blocks.whitelist).toEqual(unit.allowed_blocks);
    });

    it('retains seat-only submissions in the batch export, including work with no run', async () => {
      const { class_id } = await api('classes', { name: '批次收取验收', grade: '四年级', is_batch: true });
      const { plan_id } = await api('lesson-plans', {
        class_id, title: '核对交卷',
        units: [{ unit_id: 'BASE-XQ-03', level: 2, allowed_blocks: [], open_params: [] }],
      });
      const { session_id, class_code } = await api('sessions/start', { class_id, plan_id });
      const { claim_token, initial_program } = await api('student/join', { seat_no: 4, class_code });
      const seat = { session_id, seat_no: 4, unit_id: 'BASE-XQ-03', claim_token };
      await api('student/help', { ...seat, active: true });
      await api('student/works', { ...seat, program: initial_program, params: {} });
      // Starting a replacement lesson must run the same collection path as an explicit end.
      await lesson(3);
      const grades = await (await request('exports/grades?format=csv&class_id=' + class_id)).text();
      expect(grades).toMatch(/SEAT-04.*BASE-XQ-03.*下课自动提交/);
      const archived = (await api('sessions/' + session_id + '/replay?seat_no=4')).work;
      expect(archived).toMatchObject({ status: 'submitted', auto_submitted: true });
    });

    it('collects 45 concurrent seats and ranks real runs beyond the 12-item rotation', async () => {
      const { class_id } = await api('classes', { name: '整班收取验收', grade: '四年级', is_batch: true });
      const unit_id = 'BASE-XQ-03';
      const { plan_id } = await api('lesson-plans', { class_id, title: '整班巡检',
        units: [{ unit_id, level: 2, open_params: ['speed', 'safety_distance'] }],
      });
      const { session_id, class_code } = await api('sessions/start', { class_id, plan_id });
      const bundle = getUnitBundle(unit_id)!;
      const results = [bundle.referenceProgram, { ...bundle.referenceProgram, blocks: [] }].map((program) => {
        const engine = new LightweightKinematicBackend();
        engine.loadScene(getSceneDefinition(bundle.task.scene.scene_id), bundle.task.scene.anchors);
        const run = engine.executeProgram(bundle.task, program);
        return {
          program, params: run.effectiveParams, seed: run.seed, outcome: run.outcome, duration_s: run.durationS,
          auto_score: run.autoScore, error_code: run.errorCode, photos_count: run.photosCount, events: run.events,
        };
      });
      expect(results[0].outcome).toBe('completed');
      expect(results[1].outcome).not.toBe('completed');
      const seats = await Promise.all(Array.from({ length: 45 }, async (_, i) => {
        const seat_no = i + 1;
        const { claim_token } = await api('student/join', { class_code, seat_no });
        return { session_id, seat_no, unit_id, claim_token };
      }));
      await Promise.all(seats.map(async (seat, i) => {
        const run = results[i % 3 === 0 ? 0 : 1];
        if (i % 3 !== 2) await api('student/runs', { ...seat, ...run, run_id: 'whole-' + i });
        await api('student/works', { ...seat, program: run.program, params: run.params, submit: i % 2 === 0 });
      }));
      const live = await api('showcase/live');
      expect(live.kpis).toMatchObject({ active_count: 45, completed_count: 15, completion_rate_pct: 33 });
      expect(live.featured_runs).toHaveLength(12);
      const ranked = rankChallengeSeats(live.seats);
      expect(ranked).toHaveLength(30);
      expect(ranked.filter((r) => r.passed)).toHaveLength(15);
      for (const entry of ranked) expect(entry.score).toBe(results[entry.passed ? 0 : 1].auto_score);
      expect(classifySeatHeat(live.seats[2])).toBe('submitted');
      const first = seats[0];
      const grade = await api('sessions/' + session_id + '/replay?seat_no=1');
      const attempts = await Promise.all([0, 1].map(() => request('sessions/' + session_id + '/works/1/return', {
        unit_id, expected_saved_at: grade.work.saved_at,
      })));
      expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await api('student/works', { ...first, program: results[0].program, params: {}, submit: true })).status).toBe('submitted');
      await api('sessions/' + session_id + '/control', { action: 'end', confirmed: true });
      const { last_collection: last } = await api('sessions/active');
      expect(last.assigned_seats).toEqual([]);
      expect(last.works).toHaveLength(45);
      expect(new Set(last.works.map((w: { work_id: string }) => w.work_id)).size).toBe(45);
      expect(last.works.filter((w: { auto_submitted: boolean }) => w.auto_submitted)).toHaveLength(22);
      expect(last.works.filter((w: { completed: boolean }) => w.completed)).toHaveLength(15);
    });
  });
}
