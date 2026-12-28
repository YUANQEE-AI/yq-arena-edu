import crypto from 'node:crypto';
import type { EvaluationRecord, HelpRecord, RunRecord, SeatDashboardItem, WorkRecord, WorkSummary } from '@yq-edu/shared';
import { getSceneFamilyName, getUnitBundle } from '@yq-edu/curriculum';
import type { ArenaDatabase } from '../db.js';

  export function buildDashboard(host: ArenaDatabase,
    sessionId: string,
    onlineSeats: Map<number, { clientVersion: string | null }>,
    runningSeats: Set<number>,
    focusStates?: Map<number, { focused: boolean; awayCount: number }>,
    guardStates?: Map<number, { osGuardActive: boolean; clientPlatform: 'desktop' | 'web' | null }>,
    agentSeats?: Set<number>,
  ): {
    seats: SeatDashboardItem[];
    help_queue: HelpRecord[];
    session: Record<string, unknown>;
    active_unit_id: string;
  } | null {
    const session = host.db.prepare('SELECT * FROM sessions WHERE session_id = ?').get(sessionId) as
      | Record<string, unknown>
      | undefined;
    if (!session) return null;

    const cfg = host.getConfig();
    const cls = host.db.prepare('SELECT * FROM classes WHERE class_id = ?').get(session.class_id as string) as Record<string, unknown> | undefined;
    const plan = host.getSessionPlan(sessionId);
    if (!cls || !plan) return null;
    const planUnits = JSON.parse(String(plan.units_json)) as Array<{ unit_id: string }>;
    const activeUnitIdx = Math.min(Number(session.active_unit_index) || 0, Math.max(0, planUnits.length - 1));
    const activeUnitId = planUnits[activeUnitIdx]?.unit_id ?? 'BASE-XQ-03';

    const seatCapacity = host.getSeatCapacity();
    const displayMode = String(cls.display_mode ?? 'name');
    const isBatch = Boolean(cls.is_batch);

    const tempSeating = JSON.parse(String(session.temp_seating_json || '{}')) as Record<string, string[]>;
    const absentSet = new Set(JSON.parse(String(session.absent_nos_json || '[]')) as string[]);
    const lockedSeatSet = new Set(JSON.parse(String(session.locked_seats_json || '[]')) as number[]);
    const blackScreenAll = Boolean(session.black_screen);
    const blackScreenSeatSet = new Set(JSON.parse(String(session.black_screen_seats_json || '[]')) as number[]);
    const inputLockedAll = Boolean(session.input_locked);
    const inputLockedSeatSet = new Set(JSON.parse(String(session.input_locked_seats_json || '[]')) as number[]);
    const nameMap =
      isBatch || displayMode === 'student_no'
        ? new Map<string, string>()
        : host.getStudentNameMapForClass(String(session.class_id));

    const baseSeatRows = host.db
      .prepare('SELECT seat_no, student_nos_json FROM seat_maps WHERE class_id = ?')
      .all(session.class_id as string) as Array<{ seat_no: number; student_nos_json: string }>;
    const baseSeatMap = new Map<number, string[]>();
    for (const r of baseSeatRows) baseSeatMap.set(r.seat_no, JSON.parse(r.student_nos_json));

    const regRows = host.db
      .prepare('SELECT seat_no, mac_address, ip_address, binding_source, client_version FROM seat_registry')
      .all() as Array<{
      seat_no: number;
      mac_address: string | null;
      ip_address: string | null;
      binding_source: string | null;
      client_version: string | null;
    }>;
    const regMap = new Map(regRows.map((r) => [r.seat_no, r]));

    const workRows = host.db
      .prepare('SELECT seat_no, status, saved_at FROM works WHERE session_id = ? AND unit_id = ?')
      .all(sessionId, activeUnitId) as Array<Record<string, unknown>>;
    const workMap = new Map(workRows.map((w) => [Number(w.seat_no), w]));

    const runRows = host.db
      .prepare('SELECT run_id, seat_no, duration_s, outcome, started_at, auto_score FROM run_records WHERE session_id = ? AND unit_id = ? ORDER BY started_at ASC')
      .all(sessionId, activeUnitId) as Array<{
      run_id: string;
      seat_no: number;
      duration_s: number;
      auto_score: number;
      outcome: string;
      started_at: string;
    }>;
    const runsBySeat = new Map<number, typeof runRows>();
    for (const rr of runRows) {
      const list = runsBySeat.get(rr.seat_no) ?? [];
      list.push(rr);
      runsBySeat.set(rr.seat_no, list);
    }

    const helpRows = host.db
      .prepare("SELECT * FROM help_records WHERE session_id = ? AND status = 'open' ORDER BY created_at ASC")
      .all(sessionId) as Array<Record<string, unknown>>;
    const helpQueue: HelpRecord[] = helpRows.map((h) => ({
      help_id: String(h.help_id),
      session_id: String(h.session_id),
      seat_no: Number(h.seat_no),
      student_nos: JSON.parse(String(h.student_nos_json)),
      created_at: String(h.created_at),
      status: 'open',
      resolved_at: null,
    }));
    const helpBySeat = new Map(helpQueue.map((h) => [h.seat_no, h]));

    const seats: SeatDashboardItem[] = [];
    for (let s = 1; s <= seatCapacity; s++) {
      const nos = tempSeating[String(s)] ?? baseSeatMap.get(s) ?? [];
      const presentNos = nos.filter((n) => !absentSet.has(n));
      const absentNos = nos.filter((n) => absentSet.has(n));
      const displayNames = isBatch
        ? onlineSeats.has(s) || workMap.has(s) || (runsBySeat.get(s)?.length ?? 0) > 0
          ? [`研学 ${String(s).padStart(2, '0')} 号`]
          : []
        : presentNos.map((n) => (displayMode === 'student_no' ? n : (nameMap.get(n) ?? n)));

      const sRuns = runsBySeat.get(s) ?? [];
      const completedRuns = sRuns.filter((r) => r.outcome === 'completed');
      const bestDur = completedRuns.length > 0 ? Math.min(...completedRuns.map((r) => r.duration_s)) : null;
      const lastRun = sRuns.length > 0 ? sRuns[sRuns.length - 1] : null;
      const work = workMap.get(s);
      const help = helpBySeat.get(s);
      const reg = regMap.get(s);
      const onlineInfo = onlineSeats.get(s);
      const cVer = onlineInfo?.clientVersion ?? reg?.client_version ?? null;

      let status: SeatDashboardItem['status'] = 'not_started';
      if (work?.status === 'pending_sync') status = 'pending_sync';
      else if (work?.status === 'submitted') status = 'submitted';
      else if (work?.status === 'returned') status = 'returned';
      else if (runningSeats.has(s)) status = 'running';
      else if (completedRuns.length > 0) status = 'completed';
      else if (work || sRuns.length > 0 || onlineInfo) status = 'editing';

      const focusInfo = focusStates?.get(s);
      const guardInfo = guardStates?.get(s);
      seats.push({
        seat_no: s,
        mac_address: reg?.mac_address ?? null,
        ip_address: reg?.ip_address ?? null,
        binding_source: (reg?.binding_source as SeatDashboardItem['binding_source']) ?? null,
        student_nos: presentNos,
        display_names: displayNames,
        absent_nos: absentNos,
        online: Boolean(onlineInfo),
        status,
        work_saved_at: work ? String(work.saved_at) : null,
        run_count: sRuns.length,
        best_duration_s: bestDur,
        best_auto_score: sRuns.length ? Math.max(...(completedRuns.length ? completedRuns : sRuns).map((r) => r.auto_score)) : null,
        best_outcome: completedRuns.length > 0 ? 'completed' : ((lastRun?.outcome as SeatDashboardItem['best_outcome']) ?? null),
        last_run_id: lastRun?.run_id ?? null,
        help_active: Boolean(help),
        help_since: help?.created_at ?? null,
        pending_sync: work?.status === 'pending_sync',
        client_version: cVer,
        version_mismatch: Boolean(cVer && cVer !== cfg.client_version),
        seat_locked: lockedSeatSet.has(s),
        black_screen: blackScreenAll || blackScreenSeatSet.has(s),
        input_locked: inputLockedAll || inputLockedSeatSet.has(s),
        os_guard_active: Boolean(guardInfo?.osGuardActive),
        agent_online: Boolean(agentSeats?.has(s)),
        client_platform: guardInfo?.clientPlatform ?? null,
        focused: onlineInfo ? (focusInfo ? focusInfo.focused : true) : true,
        away_count: focusInfo?.awayCount ?? 0,
      });
    }

    return { seats, help_queue: helpQueue, session, active_unit_id: activeUnitId };
  }

  /**
   * 汇总单个学生的学习档案（TE-16 / 第 5.3 节）
   */
  export function buildStudentPortfolio(host: ArenaDatabase, studentNo: string) {
    const student = host.db.prepare('SELECT * FROM students WHERE student_no = ?').get(studentNo) as
      | Record<string, unknown>
      | undefined;
    if (!student) return null;
    const cls = host.db.prepare('SELECT * FROM classes WHERE class_id = ?').get(String(student.class_id)) as Record<string, unknown>;
    const cfg = host.getConfig();
    const name = host.decryptStudentName(String(student.name_enc));

    // Use recorded authors, not today's seating. Never load other pupils' programs or events here.
    const myRuns = host.db.prepare(
      `SELECT run_id, session_id, seat_no, unit_id, params_json, started_at, duration_s, outcome, auto_score
       FROM run_records WHERE EXISTS (SELECT 1 FROM json_each(student_nos_json) WHERE value = ?)
       ORDER BY started_at DESC, rowid DESC`,
    ).all(studentNo);
    const myHelps = host.db.prepare(
      `SELECT help_id, session_id, seat_no, unit_id, created_at, status
       FROM help_records WHERE EXISTS (SELECT 1 FROM json_each(student_nos_json) WHERE value = ?)`,
    ).all(studentNo);
    const workRows = host.db.prepare(
      `SELECT w.work_id, w.session_id, w.seat_no, w.unit_id, w.saved_at, w.status, w.auto_submitted, w.synced_after_end
       FROM works w JOIN sessions s ON s.session_id = w.session_id
       WHERE EXISTS (SELECT 1 FROM json_each(w.student_nos_json) WHERE value = ?)
       ORDER BY s.started_at DESC, w.saved_at DESC, w.rowid DESC`,
    ).all(studentNo);
    const worksByUnit = new Map<string, WorkSummary>();
    for (const w of workRows) {
      const uid = String(w.unit_id);
      if (!worksByUnit.has(uid)) worksByUnit.set(uid, {
        work_id: String(w.work_id), session_id: String(w.session_id), seat_no: Number(w.seat_no), unit_id: uid,
        saved_at: String(w.saved_at), status: w.status as WorkRecord['status'],
        auto_submitted: Boolean(w.auto_submitted), synced_after_end: Boolean(w.synced_after_end),
      });
    }

    const evalRows = host.db
      .prepare('SELECT * FROM evaluations WHERE student_no = ?')
      .all(studentNo) as Array<Record<string, unknown>>;
    const evalMap = new Map<string, EvaluationRecord>(
      evalRows.map((e) => [
        String(e.unit_id),
        {
          eval_id: String(e.eval_id),
          student_no: String(e.student_no),
          class_id: String(e.class_id),
          unit_id: String(e.unit_id),
          rubric_scores: JSON.parse(String(e.rubric_scores_json)),
          overall_grade: String(e.overall_grade) as EvaluationRecord['overall_grade'],
          comment: String(e.comment),
          teacher_name: String(e.teacher_name),
          updated_at: String(e.updated_at),
        },
      ]),
    );

    const myQuizzes = host.db.prepare(
      `SELECT unit_id, passed, correct_count, total_count, badge_name, updated_at FROM lesson_quiz_records
       WHERE EXISTS (SELECT 1 FROM json_each(student_nos_json) WHERE value = ?) ORDER BY updated_at DESC`,
    ).all(studentNo);
    const quizByUnit = new Map<
      string,
      { passed: boolean; correct_count: number; total_count: number; badge_name: string | null; updated_at: string }
    >();
    for (const q of myQuizzes) {
      const uid = String(q.unit_id);
      const prev = quizByUnit.get(uid);
      const passed = Boolean(q.passed);
      const correct = Number(q.correct_count ?? 0);
      const total = Number(q.total_count ?? 0);
      const badgeName = q.badge_name ? String(q.badge_name) : null;
      const updatedAt = String(q.updated_at);
      if (!prev || (passed && !prev.passed) || (passed === prev.passed && correct > prev.correct_count)) {
        quizByUnit.set(uid, { passed, correct_count: correct, total_count: total, badge_name: badgeName, updated_at: updatedAt });
      }
    }

    const helpCountByUnit = new Map<string, number>();
    for (const h of myHelps) {
      const uid = h.unit_id ? String(h.unit_id) : '';
      if (uid) helpCountByUnit.set(uid, (helpCountByUnit.get(uid) ?? 0) + 1);
    }

    const unitIds = new Set<string>([
      ...worksByUnit.keys(),
      ...myRuns.map((r) => String(r.unit_id)),
      ...helpCountByUnit.keys(),
      ...evalMap.keys(),
      ...quizByUnit.keys(),
    ]);
    const units = Array.from(unitIds).map((uid) => {
      const bundle = getUnitBundle(uid);
      const uRuns = myRuns.filter((r) => String(r.unit_id) === uid);
      const completed = uRuns.filter((r) => r.outcome === 'completed');
      const bestDur = completed.length > 0 ? Math.min(...completed.map((r) => Number(r.duration_s))) : null;
      const bestScore = completed.length > 0 ? Math.max(...completed.map((r) => Number(r.auto_score))) : uRuns.length > 0 ? Math.max(...uRuns.map((r) => Number(r.auto_score))) : null;
      const ev = evalMap.get(uid);
      const qz = quizByUnit.get(uid);
      return {
        unit_id: uid,
        title: bundle?.task.title ?? uid,
        scene_name: bundle ? getSceneFamilyName(bundle.task.scene.scene_id) : '未知场景',
        latest_work: worksByUnit.get(uid) ?? null,
        run_count: uRuns.length,
        help_count: helpCountByUnit.get(uid) ?? 0,
        best_outcome: completed.length > 0 ? 'completed' : uRuns[0] ? String(uRuns[0].outcome) : null,
        best_duration_s: bestDur,
        auto_score_ref: bestScore,
        quiz_passed: Boolean(qz?.passed),
        quiz_correct: qz?.correct_count ?? 0,
        quiz_total: qz?.total_count ?? (bundle?.task.meta.lesson?.quiz.length ?? 0),
        badge_name: qz?.passed ? (qz.badge_name ?? bundle?.task.meta.lesson?.badge.name ?? null) : null,
        teacher_grade: ev?.overall_grade ?? null,
        comment: ev?.comment ?? '',
        rubric_scores: ev?.rubric_scores ?? [],
        rubric_template: bundle?.task.rubric ?? [],
      };
    });

    const earnedBadges = units
      .filter((u) => u.quiz_passed && u.badge_name)
      .map((u) => ({
        unit_id: u.unit_id,
        unit_title: u.title,
        badge_name: u.badge_name!,
        earned_at: quizByUnit.get(u.unit_id)?.updated_at ?? '',
      }));

    const completedUnits = units.filter((u) => u.best_outcome === 'completed').length;
    return {
      school_name: cfg.school_name,
      venue_name: cfg.venue_name,
      student_no: studentNo,
      name,
      class_id: String(cls.class_id),
      class_name: String(cls.name),
      grade: String(cls.grade),
      semester: String(cls.semester),
      archived: Boolean(cls.archived),
      completed_units: completedUnits,
      earned_badges_count: earnedBadges.length,
      earned_badges: earnedBadges,
      total_runs: myRuns.length,
      total_helps: myHelps.length,
      units,
      timeline: [
        ...myRuns.slice(0, 30).map((r) => ({
          kind: 'run' as const,
          id: String(r.run_id),
          session_id: String(r.session_id),
          unit_id: String(r.unit_id),
          unit_title: getUnitBundle(String(r.unit_id))?.task.title ?? String(r.unit_id),
          t: String(r.started_at),
          seat_no: Number(r.seat_no),
          outcome: String(r.outcome),
          duration_s: Number(r.duration_s),
          auto_score: Number(r.auto_score),
          params: JSON.parse(String(r.params_json)),
        })),
        ...myHelps.map((h) => ({
          kind: 'help' as const,
          id: String(h.help_id),
          session_id: String(h.session_id),
          unit_id: String(h.unit_id ?? ''),
          unit_title: getUnitBundle(String(h.unit_id ?? ''))?.task.title ?? '举手求助',
          t: String(h.created_at),
          seat_no: Number(h.seat_no),
          outcome: String(h.status),
          duration_s: 0,
          auto_score: 0,
          params: {},
        })),
      ].sort((a, b) => b.t.localeCompare(a.t)),
      generated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
  }

  /**
   * 第十一章 / SV-17：脱敏指标统计（不含任何姓名与学号）
   */
  export function computeAnonymizedMetrics(host: ArenaDatabase) {
    const runs = host.db
      .prepare('SELECT session_id, seat_no, unit_id, outcome, duration_s, started_at, load_time_ms, avg_fps FROM run_records ORDER BY started_at ASC')
      .all() as Array<Record<string, unknown>>;
    const helps = host.db.prepare('SELECT session_id, seat_no FROM help_records').all() as Array<Record<string, unknown>>;
    const plans = host.db.prepare('SELECT prep_duration_s FROM lesson_plans').all() as Array<{ prep_duration_s: number }>;
    const sessions = host.db.prepare('SELECT session_id, started_at FROM sessions').all() as Array<{ session_id: string; started_at: string }>;
    const crashes = (host.db.prepare("SELECT COUNT(*) as c FROM telemetry_events WHERE event_type = 'crash'").get() as { c: number }).c;

    const seatKeys = new Set(runs.map((r) => `${r.session_id}:${r.seat_no}`));
    const completedSeatKeys = new Set(runs.filter((r) => r.outcome === 'completed').map((r) => `${r.session_id}:${r.seat_no}`));
    const seatUnitKeys = new Set(runs.map((r) => `${r.session_id}:${r.seat_no}:${r.unit_id}`));

    const loadTimes = runs.map((r) => Number(r.load_time_ms)).filter((v) => Number.isFinite(v) && v > 0);
    const fpsVals = runs.map((r) => Number(r.avg_fps)).filter((v) => Number.isFinite(v) && v > 0);

    // 首个任务完成时间（建议估算：每座首次完成运行距开课时间均值）
    const sesStartMap = new Map(sessions.map((s) => [s.session_id, new Date(s.started_at).getTime()]));
    const firstFinishMin: number[] = [];
    const seenFirst = new Set<string>();
    for (const r of runs) {
      if (r.outcome !== 'completed') continue;
      const k = `${r.session_id}:${r.seat_no}`;
      if (seenFirst.has(k)) continue;
      seenFirst.add(k);
      const st = sesStartMap.get(String(r.session_id));
      const rt = new Date(String(r.started_at)).getTime();
      if (st && rt >= st) {
        firstFinishMin.push(Math.min(40, (rt - st) / 60000));
      }
    }

    const avg = (arr: number[]) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : 0);

    return {
      privacy_note: '本运行统计报告已自动隐藏全部学生姓名与学号信息',
      generated_at: new Date().toISOString(),
      total_sessions: sessions.length,
      total_runs: runs.length,
      total_helps: helps.length,
      avg_first_completion_min: avg(firstFinishMin),
      avg_helps_per_seat_session: seatKeys.size ? Math.round((helps.length / seatKeys.size) * 100) / 100 : 0,
      class_completion_rate_pct: seatKeys.size ? Math.round((completedSeatKeys.size / seatKeys.size) * 1000) / 10 : 0,
      avg_runs_per_seat_unit: seatUnitKeys.size ? Math.round((runs.length / seatUnitKeys.size) * 100) / 100 : 0,
      avg_prep_duration_min: Math.round((avg(plans.map((p) => p.prep_duration_s)) / 60) * 10) / 10,
      crash_rate_per_100_sessions: sessions.length ? Math.round((crashes / sessions.length) * 10000) / 100 : 0,
      avg_scene_load_time_ms: Math.round(avg(loadTimes)),
      avg_viewport_fps: avg(fpsVals),
    };
  }

  /**
   * SV-18 / IF-30：按学号彻底删除该生花名册、座次、作品、运行记录、求助与档案
   * （若该座为双人同座，仅从 student_nos_json 移除该学号，不破坏同桌数据；若仅该生一人则整条删除！）
   */
  export function deleteStudentCompletely(
    host: ArenaDatabase,
    studentNo: string,
    actor = 'admin',
    actorRole = 'admin',
  ): {
    deleted: boolean;
    removedRuns: number;
    removedWorks: number;
    removedEvals: number;
    removedHelps: number;
  } {
    return host.writeTransaction(() => {
      const exists = Boolean(host.db.prepare('SELECT student_no FROM students WHERE student_no = ?').get(studentNo));
      let touchedRosterOrSeat = exists;
      // 1. 座次表
      const seatMaps = host.db.prepare('SELECT class_id, seat_no, student_nos_json FROM seat_maps').all() as Array<{
        class_id: string;
        seat_no: number;
        student_nos_json: string;
      }>;
      for (const sm of seatMaps) {
        const nos = JSON.parse(sm.student_nos_json) as string[];
        if (nos.includes(studentNo)) {
          touchedRosterOrSeat = true;
          host.db
            .prepare('UPDATE seat_maps SET student_nos_json = ? WHERE class_id = ? AND seat_no = ?')
            .run(JSON.stringify(nos.filter((n) => n !== studentNo)), sm.class_id, sm.seat_no);
        }
      }

    // 2. 课堂临时调座与缺勤
    const sessions = host.db.prepare('SELECT session_id, temp_seating_json, absent_nos_json FROM sessions').all() as Array<{
      session_id: string;
      temp_seating_json: string;
      absent_nos_json: string;
    }>;
    for (const ses of sessions) {
      const ts = JSON.parse(ses.temp_seating_json || '{}') as Record<string, string[]>;
      let changed = false;
      for (const k of Object.keys(ts)) {
        if (ts[k].includes(studentNo)) {
          ts[k] = ts[k].filter((n) => n !== studentNo);
          changed = true;
        }
      }
      const abs = (JSON.parse(ses.absent_nos_json || '[]') as string[]).filter((n) => n !== studentNo);
      if (changed || ses.absent_nos_json.includes(studentNo)) {
        host.db
          .prepare('UPDATE sessions SET temp_seating_json = ?, absent_nos_json = ? WHERE session_id = ?')
          .run(JSON.stringify(ts), JSON.stringify(abs), ses.session_id);
      }
    }

    // 3. 运行记录
    let removedRuns = 0;
    const runs = host.db.prepare('SELECT run_id, student_nos_json FROM run_records').all() as Array<{
      run_id: string;
      student_nos_json: string;
    }>;
    for (const r of runs) {
      const nos = JSON.parse(r.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        host.db.prepare('DELETE FROM run_records WHERE run_id = ?').run(r.run_id);
      } else {
        host.db.prepare('UPDATE run_records SET student_nos_json = ? WHERE run_id = ?').run(JSON.stringify(remain), r.run_id);
      }
      removedRuns++;
    }

    // 4. 作品与快照
    let removedWorks = 0;
    const works = host.db.prepare('SELECT work_id, student_nos_json FROM works').all() as Array<{
      work_id: string;
      student_nos_json: string;
    }>;
    for (const w of works) {
      const nos = JSON.parse(w.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        host.db.prepare('DELETE FROM works WHERE work_id = ?').run(w.work_id);
      } else {
        host.db.prepare('UPDATE works SET student_nos_json = ? WHERE work_id = ?').run(JSON.stringify(remain), w.work_id);
      }
      removedWorks++;
    }

    const snaps = host.db.prepare('SELECT snapshot_id, student_nos_json FROM work_snapshots').all() as Array<{
      snapshot_id: string;
      student_nos_json: string;
    }>;
    for (const s of snaps) {
      const nos = JSON.parse(s.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        host.db.prepare('DELETE FROM work_snapshots WHERE snapshot_id = ?').run(s.snapshot_id);
      } else {
        host.db.prepare('UPDATE work_snapshots SET student_nos_json = ? WHERE snapshot_id = ?').run(JSON.stringify(remain), s.snapshot_id);
      }
    }

    // 5. 求助记录
    let removedHelps = 0;
    const helps = host.db.prepare('SELECT help_id, student_nos_json FROM help_records').all() as Array<{
      help_id: string;
      student_nos_json: string;
    }>;
    for (const h of helps) {
      const nos = JSON.parse(h.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        host.db.prepare('DELETE FROM help_records WHERE help_id = ?').run(h.help_id);
      } else {
        host.db.prepare('UPDATE help_records SET student_nos_json = ? WHERE help_id = ?').run(JSON.stringify(remain), h.help_id);
      }
      removedHelps++;
    }

    // 5b. 原理测验与徽章记录
    const quizRows = host.db.prepare('SELECT quiz_id, student_nos_json FROM lesson_quiz_records').all() as Array<{
      quiz_id: string;
      student_nos_json: string;
    }>;
    let removedQuizzes = 0;
    for (const q of quizRows) {
      const nos = JSON.parse(q.student_nos_json) as string[];
      if (!nos.includes(studentNo)) continue;
      const remain = nos.filter((n) => n !== studentNo);
      if (remain.length === 0) {
        host.db.prepare('DELETE FROM lesson_quiz_records WHERE quiz_id = ?').run(q.quiz_id);
      } else {
        host.db.prepare('UPDATE lesson_quiz_records SET student_nos_json = ? WHERE quiz_id = ?').run(JSON.stringify(remain), q.quiz_id);
      }
      removedQuizzes++;
    }

    // 6. 评价、档案快照、430 考勤与花名册
    const evInfo = host.db.prepare('DELETE FROM evaluations WHERE student_no = ?').run(studentNo);
    const removedEvals = Number(evInfo.changes ?? 0);
    const snapInfo = host.db.prepare('DELETE FROM portfolio_snapshots WHERE student_no = ?').run(studentNo);
    const removedSnaps = Number(snapInfo.changes ?? 0);
    const attInfo = host.db.prepare('DELETE FROM afterschool_attendance WHERE student_no = ?').run(studentNo);
    const removedAttendance = Number(attInfo.changes ?? 0);
    host.db.prepare('DELETE FROM students WHERE student_no = ?').run(studentNo);

    const anyRemoved =
      touchedRosterOrSeat ||
      removedRuns > 0 ||
      removedWorks > 0 ||
      removedEvals > 0 ||
      removedHelps > 0 ||
      removedQuizzes > 0 ||
      removedSnaps > 0 ||
      removedAttendance > 0;
    if (anyRemoved) {
      host.logAudit(
        actor,
        actorRole,
        'delete_student',
        `已按学号彻底删除 1 名学生的全部数据（本机备份副本随 30 天保留期滚动删除）`,
      );
    }
    return { deleted: anyRemoved, removedRuns, removedWorks, removedEvals, removedHelps };
    });
  }

  export function getSeatRuns(host: ArenaDatabase, sessionId: string, seatNo: number, unitId: string): RunRecord[] {
    const rows = host.db
      .prepare('SELECT * FROM run_records WHERE session_id = ? AND seat_no = ? AND unit_id = ? ORDER BY started_at ASC')
      .all(sessionId, seatNo, unitId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      run_id: String(r.run_id),
      session_id: String(r.session_id),
      seat_no: Number(r.seat_no),
      student_nos: JSON.parse(String(r.student_nos_json)),
      unit_id: String(r.unit_id),
      program: JSON.parse(String(r.program_json)),
      params: JSON.parse(String(r.params_json)),
      weights: r.weights_json ? JSON.parse(String(r.weights_json)) : undefined,
      seed: Number(r.seed),
      started_at: String(r.started_at),
      duration_s: Number(r.duration_s),
      outcome: String(r.outcome) as RunRecord['outcome'],
      error_code: String(r.error_code),
      auto_score: Number(r.auto_score),
      collision_pos: r.collision_pos_json ? JSON.parse(String(r.collision_pos_json)) : null,
      photos_count: Number(r.photos_count),
      events: JSON.parse(String(r.events_json)),
      speed_multiplier: Number(r.speed_multiplier ?? 1),
      load_time_ms: r.load_time_ms ? Number(r.load_time_ms) : undefined,
      avg_fps: r.avg_fps ? Number(r.avg_fps) : undefined,
    }));
  }

  export function getSeatQuiz(host: ArenaDatabase,
    sessionId: string,
    seatNo: number,
    unitId: string,
  ): {
    answers: Record<number, number>;
    correct_count: number;
    total_count: number;
    passed: boolean;
    badge_name: string | null;
    updated_at: string;
  } | null {
    const r = host.db
      .prepare('SELECT * FROM lesson_quiz_records WHERE session_id = ? AND seat_no = ? AND unit_id = ?')
      .get(sessionId, seatNo, unitId) as Record<string, unknown> | undefined;
    if (!r) return null;
    const rawAns = JSON.parse(String(r.answers_json || '{}')) as Record<string, number>;
    const answers: Record<number, number> = {};
    for (const [k, v] of Object.entries(rawAns)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && typeof v === 'number') answers[idx] = v;
    }
    return {
      answers,
      correct_count: Number(r.correct_count ?? 0),
      total_count: Number(r.total_count ?? 0),
      passed: Boolean(r.passed),
      badge_name: r.badge_name ? String(r.badge_name) : null,
      updated_at: String(r.updated_at),
    };
  }

  export function upsertSeatQuiz(host: ArenaDatabase, params: {
    sessionId: string;
    seatNo: number;
    studentNos: string[];
    unitId: string;
    answers: Record<number, number>;
    correctCount: number;
    totalCount: number;
    passed: boolean;
    badgeName: string | null;
  }) {
    const now = new Date().toISOString();
    const existing = host.db
      .prepare('SELECT quiz_id FROM lesson_quiz_records WHERE session_id = ? AND seat_no = ? AND unit_id = ?')
      .get(params.sessionId, params.seatNo, params.unitId) as { quiz_id: string } | undefined;
    const quizId = existing?.quiz_id ?? `qz_${Date.now()}_${params.seatNo}_${crypto.randomBytes(2).toString('hex')}`;
    host.db
      .prepare(
        `INSERT INTO lesson_quiz_records (
          quiz_id, session_id, seat_no, student_nos_json, unit_id, answers_json,
          correct_count, total_count, passed, badge_name, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, seat_no, unit_id) DO UPDATE SET
          student_nos_json = excluded.student_nos_json,
          answers_json = excluded.answers_json,
          correct_count = excluded.correct_count,
          total_count = excluded.total_count,
          passed = excluded.passed,
          badge_name = excluded.badge_name,
          updated_at = excluded.updated_at`,
      )
      .run(
        quizId,
        params.sessionId,
        params.seatNo,
        JSON.stringify(params.studentNos),
        params.unitId,
        JSON.stringify(params.answers),
        params.correctCount,
        params.totalCount,
        params.passed ? 1 : 0,
        params.badgeName,
        now,
      );
    return {
      quiz_id: quizId,
      answers: params.answers,
      correct_count: params.correctCount,
      total_count: params.totalCount,
      passed: params.passed,
      badge_name: params.badgeName,
      updated_at: now,
    };
  }

  export function getSeatWork(host: ArenaDatabase, sessionId: string, seatNo: number, unitId: string): WorkRecord | null {
    const w = host.db
      .prepare('SELECT * FROM works WHERE session_id = ? AND seat_no = ? AND unit_id = ?')
      .get(sessionId, seatNo, unitId) as Record<string, unknown> | undefined;
    if (!w) return null;
    return {
      work_id: String(w.work_id),
      session_id: String(w.session_id),
      seat_no: Number(w.seat_no),
      student_nos: JSON.parse(String(w.student_nos_json)),
      unit_id: String(w.unit_id),
      program: JSON.parse(String(w.program_json)),
      params: JSON.parse(String(w.params_json)),
      weights: w.weights_json ? JSON.parse(String(w.weights_json)) : undefined,
      saved_at: String(w.saved_at),
      status: String(w.status) as WorkRecord['status'],
      auto_submitted: Boolean(w.auto_submitted),
      synced_after_end: Boolean(w.synced_after_end),
      revision_note: w.revision_note ? String(w.revision_note) : null,
    };
  }

