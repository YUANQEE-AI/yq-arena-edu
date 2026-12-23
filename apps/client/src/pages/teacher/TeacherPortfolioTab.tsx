import React from 'react';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  DEFAULT_STUDENT_SEATS,
  getRobotSpec,
  LEVEL_LABELS,
  maxOpenParamsForLevel,
  tBillingMode,
  tGrade,
  tLicenseType,
  tOutcome,
  tWorkStatus,
  type BlockCategory,
  type BlockType,
  type DifficultyLevel,
  type HelpRecord,
  type LessonContent,
  type LessonPlanUnitConfig,
  type MeterBillingMode,
  type RubricGrade,
  type RunRecord,
  type SeatDashboardItem,
  type TaskDescription,
} from '@yq-edu/shared';
import { LightweightKinematicBackend, type SceneDefinition } from '@yq-edu/sim-engine';
import type { CURRICULUM_FRAMEWORK, TrainedReplayData } from '@yq-edu/curriculum';
import {
  Users,
  Library,
  ClipboardList,
  MonitorPlay,
  FileText,
  Compass,
  Settings,
  Upload,
  Download,
  Printer,
  Plus,
  Copy,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Maximize2,
  X,
  CheckCircle2,
  Lock,
  Unlock,
  ShieldAlert,
  MonitorOff,
  Keyboard,
  Power,
  BellRing,
  BookOpen,
  Puzzle,
  Info,
  Presentation,
  Undo2,
  UserPlus,
  Archive,
  Hand,
  AlertTriangle,
  Sparkles,
  LogOut,
  Eye,
  Clock,
  Search,
  RefreshCw,
  MoreHorizontal,
  Lightbulb,
  Cpu,
  Zap,
  Award,
  ChevronLeft,
  ChevronRight,
  Layers,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react';
import { AppTopBar, StatusPill } from '../../components/AppChrome';
import { AuthLoginPage } from '../../components/AuthLoginPage';
import { ConfirmDialog, ToastBanner, type ConfirmDialogProps } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import { SceneIllustration } from '../../components/SceneIllustration';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { StudentPreviewInput } from '../student/StudentFlow';
import { downloadStudentReportPng } from '../../utils/student-report';

import {
  ApiError,
  apiRequest,
  buildDownloadUrl,
  getAuthToken,
  isDemoMode,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';


export const TeacherPortfolioTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const {
    classes,
    evalComment,
    evalUnitId,
    loadPortfolio,
    normalClasses,
    notify,
    pfStudentNo,
    portfolio,
    rubricScores,
    selectedClassId,
    setEvalComment,
    setEvalUnitId,
    setPfStudentNo,
    setRubricScores,
    setSelectedClassId,
    students,
    tab,
  } = ctx;
  return (
    <>
          {tab === 'portfolio' && (
            <div className="grid gap-5 lg:grid-cols-12">
              {/* 左侧学生列表 */}
              <div className="flex flex-col gap-2 rounded-2xl border border-[#E2E8F0] bg-[#EFF3F8]/65 p-3 lg:col-span-3 lg:max-h-[calc(100vh-9rem)] lg:self-start">
                <Select value={selectedClassId} onValueChange={setSelectedClassId}>
                  <SelectTrigger className="w-full yq-panel px-2.5 py-2 text-sm font-bold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {normalClasses.map((c) => (
                      <SelectItem key={c.class_id} value={c.class_id}>{c.name}{c.archived ? ' [已归档]' : ''}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="max-h-[540px] min-h-0 flex-1 space-y-1.5 overflow-y-auto pt-1 pb-1 lg:max-h-none">
                  {students.map((st) => (
                    <button
                      key={st.student_no}
                      type="button"
                      onClick={() => setPfStudentNo(st.student_no)}
                      className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-sm font-bold transition cursor-pointer ${
                        pfStudentNo === st.student_no
                          ? 'bg-[#0E3386] text-white shadow-xs'
                          : 'bg-white text-[#0F172A] hover:bg-[#EAEFFA]'
                      }`}
                    >
                      <span>{st.name}</span>
                      <span className={`font-mono text-xs ${pfStudentNo === st.student_no ? 'text-slate-300' : 'text-[#616E7C]'}`}>
                        {st.student_no.slice(-4)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 右侧单生学习档案 + 量规评价 + 导出（对应线框图 W11） */}
              <div className="space-y-5 lg:col-span-9">
                {portfolio && (
                  <>
                    <div>
                      <h1 className="text-2xl font-black text-[#0F172A]">
                        {portfolio.name} · 学号 {portfolio.student_no} · {portfolio.class_name}
                      </h1>
                      <div className="mt-3 flex flex-wrap gap-2.5">
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          完成单元 {portfolio.completed_units}
                        </span>
                        <span className="rounded-full border border-[#B6DFC7] bg-[#E9F5EE] px-4 py-1 text-sm font-bold text-[#1D5C3B]">
                          原理徽章 {portfolio.earned_badges_count ?? portfolio.earned_badges?.length ?? 0} 枚
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          运行 {portfolio.total_runs} 次
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          求助 {portfolio.total_helps} 次
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-semibold text-[#475569]">
                          {portfolio.semester}
                        </span>
                      </div>
                      {portfolio.earned_badges && portfolio.earned_badges.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[#B6DFC7] bg-[#F3FAF6] px-4 py-2.5 text-xs">
                          <span className="font-extrabold text-[#1D5C3B]">已点亮具身智能徽章：</span>
                          {portfolio.earned_badges.map((b) => (
                            <span
                              key={`${b.unit_id}_${b.badge_name}`}
                              className="inline-flex items-center gap-1 rounded-full bg-[#236B46] px-2.5 py-0.5 font-bold text-white"
                            >
                              {b.badge_name}
                              <span className="opacity-80">· {b.unit_title}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 单元明细表 */}
                    <div className="overflow-hidden rounded-2xl border border-[#E2E8F0]">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-[#EFF3F8] text-[#334155]">
                          <tr>
                            <th scope="col" className="px-4 py-2.5">单元</th>
                            <th scope="col" className="px-4 py-2.5">最好结果</th>
                            <th scope="col" className="px-4 py-2.5">运行次数</th>
                            <th scope="col" className="px-4 py-2.5">原理测验 / 徽章</th>
                            <th scope="col" className="px-4 py-2.5">自动得分（仅作参考）</th>
                            <th scope="col" className="px-4 py-2.5">教师评价</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFF3F8]">
                          {portfolio.units.map((u) => (
                            <tr
                              key={u.unit_id}
                              onClick={() => {
                                setEvalUnitId(u.unit_id);
                                setRubricScores(
                                  u.rubric_scores.length > 0
                                    ? u.rubric_scores
                                    : u.rubric_template.map((rt) => ({ item: rt.item, weight: rt.weight, grade: 'good' })),
                                );
                                setEvalComment(u.comment);
                              }}
                              className={`cursor-pointer ${evalUnitId === u.unit_id ? 'bg-[#EAEFFA]/50' : 'hover:bg-[#F8FAFC]'}`}
                            >
                              <td className="px-4 py-2.5 font-bold">{u.title}</td>
                              <td className="px-4 py-2.5">
                                {u.best_outcome === 'completed' && u.best_duration_s !== null
                                  ? `完成 ${u.best_duration_s} 秒`
                                  : u.best_outcome
                                    ? tOutcome(u.best_outcome)
                                    : '未完成'}
                              </td>
                              <td className="px-4 py-2.5">{u.run_count}</td>
                              <td className="px-4 py-2.5">
                                {u.quiz_passed && u.badge_name ? (
                                  <StatusPill tone="green">{u.badge_name}</StatusPill>
                                ) : u.quiz_total ? (
                                  <span className="text-xs font-semibold text-[#64748B]">
                                    {u.quiz_correct ?? 0}/{u.quiz_total} 题
                                  </span>
                                ) : (
                                  <span className="text-xs text-[#94A3B8]">—</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-[#475569]">{u.auto_score_ref ?? '—'}</td>
                              <td className="px-4 py-2.5">
                                <StatusPill tone={u.teacher_grade === 'excellent' ? 'green' : u.teacher_grade === 'good' ? 'blue' : 'neutral'}>
                                  {u.teacher_grade ? tGrade(u.teacher_grade) : '待评价'}
                                </StatusPill>
                              </td>
                            </tr>
                          ))}
                          {portfolio.units.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-4 py-8 text-center text-[#616E7C]">
                                该生本学期暂无运行记录，仍可直接选择「巡检三个点位」录入评价。
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* 量规评分与评语区（对应线框图 W11） */}
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <h3 className="text-base font-black text-[#0F172A]">
                            本课评价　{portfolio.units.find((u) => u.unit_id === evalUnitId)?.title ?? '巡检三个点位'}
                          </h3>
                          {(() => {
                            const list = rubricScores.length ? rubricScores : [{ weight: 1, grade: 'good' as RubricGrade }];
                            const sm = { excellent: 3, good: 2, keep_going: 1 };
                            const ws = list.reduce((a, b) => a + b.weight, 0);
                            const avg = ws > 0 ? list.reduce((a, b) => a + sm[b.grade] * b.weight, 0) / ws : 2;
                            const est = avg >= 2.55 ? 'excellent' : avg >= 1.65 ? 'good' : 'keep_going';
                            return (
                              <StatusPill tone={est === 'excellent' ? 'green' : est === 'good' ? 'blue' : 'orange'}>
                                加权总评：{tGrade(est)}
                              </StatusPill>
                            );
                          })()}
                        </div>
                        <span className="text-xs text-[#475569]">
                          过程评价结论由任课教师自主评定，系统仅提供客观数据参考
                        </span>
                      </div>
                      <div className="mt-4 space-y-3">
                        {(rubricScores.length
                          ? rubricScores
                          : [
                              { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' as RubricGrade },
                              { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' as RubricGrade },
                              { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' as RubricGrade },
                            ]
                        ).map((row, idx) => (
                          <div key={idx} className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                              <span>{row.item}</span>
                              <input
                                type="number"
                                min={0.1}
                                max={0.8}
                                step={0.1}
                                disabled={portfolio.archived}
                                value={row.weight}
                                onChange={(e) => {
                                  const raw = Number(e.target.value);
                                  if (!Number.isFinite(raw)) return;
                                  const w = Math.max(0.1, Math.min(0.8, Math.round(raw * 10) / 10));
                                  setRubricScores((prev) => {
                                    const base = prev.length
                                      ? prev
                                      : [
                                          { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' as RubricGrade },
                                          { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' as RubricGrade },
                                          { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' as RubricGrade },
                                        ];
                                    return base.map((it, i) => (i === idx ? { ...it, weight: w } : it));
                                  });
                                }}
                                className="w-16 rounded border border-[#E2E8F0] bg-white px-1.5 py-0.5 text-xs text-center"
                                title="调整该项量规权重"
                              />
                            </div>
                            <RubberSegment
                              aria-label={row.item}
                              disabled={portfolio.archived}
                              value={row.grade}
                              onChange={(v) => {
                                const g = v as RubricGrade;
                                setRubricScores((prev) => {
                                  const base = prev.length
                                    ? prev
                                    : [
                                        { item: '能说清机器人要去哪里', weight: 0.4, grade: 'good' as RubricGrade },
                                        { item: '一次只改一个参数再试', weight: 0.3, grade: 'good' as RubricGrade },
                                        { item: '碰撞后能找到原因', weight: 0.3, grade: 'good' as RubricGrade },
                                      ];
                                  return base.map((it, i) => (i === idx ? { ...it, grade: g } : it));
                                });
                              }}
                              items={(['excellent', 'good', 'keep_going'] as const).map((g) => ({
                                value: g,
                                label: tGrade(g),
                              }))}
                              size="sm"
                              radius={999}
                              inset={3}
                              equalSlots
                              trackColor="#EFF3F8"
                              thumbColor="#0E3386"
                              textColor="#334155"
                              activeTextColor="#FFFFFF"
                            />
                          </div>
                        ))}
                      </div>
                      <textarea
                        disabled={portfolio.archived}
                        value={evalComment}
                        onChange={(e) => setEvalComment(e.target.value)}
                        rows={2}
                        placeholder="请输入教师评语，例如：能通过单变量对比优化参数，路线规划清晰。"
                        className="mt-4 w-full yq-panel p-3 text-sm outline-none focus:border-[#0E3386]"
                      />

                      {/* 保存与导出按钮（对应线框图 W11）—— 作为卡片页脚，随卡片一起，不再独立成行 */}
                      <div className="yq-btn-group mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-[#E2E8F0] pt-4">
                        <button
                          type="button"
                          disabled={portfolio.archived}
                          onClick={async () => {
                            await apiRequest('/api/v1/evaluations', {
                              method: 'POST',
                              role: 'teacher',
                              body: {
                                student_no: portfolio.student_no,
                                class_id: portfolio.class_id,
                                unit_id: evalUnitId || 'BASE-XQ-03',
                                rubric_scores: rubricScores,
                                comment: evalComment,
                              },
                            });
                            await loadPortfolio(portfolio.student_no);
                            notify('教师评价已保存并同步到学习档案');
                          }}
                          className="yq-btn-primary rounded-xl bg-[#252C34] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#EA5B18] disabled:opacity-40 cursor-pointer"
                        >
                          保存评价
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const lastRun = portfolio.timeline.find((it) => it.kind === 'run');
                            const curClass = classes.find((c) => c.class_id === portfolio.class_id);
                            const rubricMap: Record<string, number> = {};
                            const gradeScore = (g: RubricGrade) => (g === 'excellent' ? 96 : g === 'good' ? 84 : 70);
                            for (const rs of rubricScores) rubricMap[rs.item] = gradeScore(rs.grade);
                            void downloadStudentReportPng({
                              schoolName: portfolio.school_name || 'YQ Arena 具身智能教育实训平台',
                              className: curClass?.name ?? portfolio.class_name ?? '',
                              seatNo: lastRun?.seat_no ?? 1,
                              studentNames: [portfolio.name],
                              unitId: evalUnitId || lastRun?.unit_id || 'BASE-XQ-03',
                              unitTitle: lastRun?.unit_title ?? (evalUnitId || '实训任务'),
                              sceneName: '实训仿真场景',
                              robotName: '具身智能机器人',
                              outcome: lastRun?.outcome === 'completed' ? 'completed' : lastRun?.outcome === 'collision' ? 'collision' : lastRun?.outcome === 'timeout' ? 'timeout' : 'draft',
                              durationS: lastRun?.duration_s ?? 0,
                              autoScore: lastRun?.outcome === 'completed' ? 92 : 76,
                              attempts: portfolio.timeline.filter((it) => it.kind === 'run').length || 1,
                              blockCount: 6,
                              teacherComment: evalComment,
                              rubricScores: rubricMap,
                            });
                            notify('已生成高清成果海报（PNG）');
                          }}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#159957] bg-[#EDF9F2] px-4 py-2.5 text-sm font-bold text-[#156E42] hover:bg-[#dcf4e6] cursor-pointer"
                        >
                          <Download className="h-4 w-4" />
                          成果海报 PNG
                        </button>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/portfolio/${portfolio.student_no}`, 'teacher')}
                          target="_blank"
                          rel="noreferrer"
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] bg-white px-5 py-2.5 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8]"
                        >
                          <Printer className="h-4 w-4" />
                          导出 PDF 档案
                        </a>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/grades?class_id=${portfolio.class_id}&format=xlsx`, 'teacher')}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#0E3386] bg-[#EAEFFA] px-5 py-2.5 text-sm font-bold text-[#0E3386] hover:bg-[#dce7fa]"
                        >
                          <Download className="h-4 w-4" />
                          导出成绩 Excel
                        </a>
                        <a
                          href={buildDownloadUrl(`/api/v1/exports/grades?class_id=${portfolio.class_id}&format=csv`, 'teacher')}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 yq-panel px-4 py-2.5 text-sm font-semibold text-[#334155] hover:bg-[#EFF3F8]"
                        >
                          导出 CSV
                        </a>
                      </div>
                    </div>

                    {/* 过程记录时间线（TE-15） */}
                    {portfolio.timeline.length > 0 && (
                      <div className="rounded-2xl border border-[#E2E8F0] p-4">
                        <h4 className="text-sm font-extrabold text-[#0F172A]">过程记录时间线（最近 {Math.min(10, portfolio.timeline.length)} 条）</h4>
                        <div className="mt-2 divide-y divide-[#EFF3F8] text-xs">
                          {portfolio.timeline.slice(0, 10).map((it) => (
                            <div key={it.id} className="flex items-center justify-between py-2">
                              <span className="font-semibold text-[#0F172A]">
                                {it.kind === 'run' ? `▶ 运行「${it.unit_title}」` : '✋ 发起举手求助'} · {String(it.seat_no).padStart(2, '0')} 号座
                              </span>
                              <span className="text-[#475569]">
                                {it.kind === 'run' ? `${tOutcome(it.outcome)} · ${it.duration_s}s` : it.outcome === 'resolved' ? '已处理' : '待处理'} · {it.t.replace('T', ' ').slice(5, 16)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
    </>
  );
};
