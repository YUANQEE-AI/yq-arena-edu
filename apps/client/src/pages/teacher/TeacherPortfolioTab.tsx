import React from 'react';
import { useWorkLabel } from './TeacherCollection';
import {
  BLOCK_CATALOG,
  BLOCK_CATEGORIES,
  DEFAULT_STUDENT_SEATS,
  getRobotSpec,
  LEVEL_LABELS,
  maxOpenParamsForLevel,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { StudentPreviewInput } from '../student/StudentFlow';

import {
  ApiError,
  apiRequest,
  downloadApiFile,
  getAuthToken,
  isDemoMode,
  openClassroomWebSocket,
  setAuthToken,
  setRuntimeMode,
} from '../../api/client';
import { CAT_ORDER, type ActiveSessionInfo, type CatalogUnit, type ClassItem, type PlanRow, type PortfolioData, type ReplayPayload, type StudentRow, type TeacherTab } from './teacher-types';
import type { TeacherPortalCtx } from './TeacherPortal';
import { useI18n } from '../../i18n';


export const TeacherPortfolioTab: React.FC<{ ctx: TeacherPortalCtx }> = ({ ctx }) => {
  const { locale, tx, tGrade, tOutcome, tUnit, tScene, tRobot, tDyn } = useI18n();
  const workLabel = useWorkLabel();
  const [saving, setSaving] = React.useState(false);
  const localizeRubricItem = (item: string): string => {
    if (item === '能说清机器人要去哪里') {
      return tx('能说清机器人要去哪里', 'Explica o destino do robô', 'Can explain where the robot is going', '能說清機器人要去哪裡');
    }
    if (item === '一次只改一个参数再试') {
      return tx('一次只改一个参数再试', 'Altera um parâmetro de cada vez', 'Changes one parameter at a time', '一次只改一個參數再試');
    }
    if (item === '碰撞后能找到原因') {
      return tx('碰撞后能找到原因', 'Identifica a causa após colisão', 'Identifies the cause after a collision', '碰撞後能找到原因');
    }
    return tDyn(item);
  };
  const {
    allCatalogUnits,
    classes,
    evalComment,
    evalUnitId,
    handleTeacherAuthErr,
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
                      <SelectItem key={c.class_id} value={c.class_id}>
                        {tDyn(c.name)}{c.archived ? tx(' [已归档]', ' [Arquivada]', ' [Archived]', ' [已歸檔]') : ''}
                      </SelectItem>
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
                        {portfolio.name} · {tx('学号', 'N.º Aluno', 'ID', '學號')} {portfolio.student_no} · {tDyn(portfolio.class_name)}
                      </h1>
                      <div className="mt-3 flex flex-wrap gap-2.5">
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          {tx('完成单元', 'Unidades concluídas', 'Units Completed', '完成單元')} {portfolio.completed_units}
                        </span>
                        <span className="rounded-full border border-[#B6DFC7] bg-[#E9F5EE] px-4 py-1 text-sm font-bold text-[#1D5C3B]">
                          {tx(
                            `原理徽章 ${portfolio.earned_badges_count ?? portfolio.earned_badges?.length ?? 0} 枚`,
                            `Insígnias: ${portfolio.earned_badges_count ?? portfolio.earned_badges?.length ?? 0}`,
                            `Badges: ${portfolio.earned_badges_count ?? portfolio.earned_badges?.length ?? 0}`,
                            `原理徽章 ${portfolio.earned_badges_count ?? portfolio.earned_badges?.length ?? 0} 枚`,
                          )}
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          {tx(`运行 ${portfolio.total_runs} 次`, `Execuções: ${portfolio.total_runs}`, `Runs: ${portfolio.total_runs}`, `執行 ${portfolio.total_runs} 次`)}
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-bold">
                          {tx(`求助 ${portfolio.total_helps} 次`, `Pedidos de ajuda: ${portfolio.total_helps}`, `Help Requests: ${portfolio.total_helps}`, `求助 ${portfolio.total_helps} 次`)}
                        </span>
                        <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1 text-sm font-semibold text-[#475569]">
                          {tDyn(portfolio.semester)}
                        </span>
                      </div>
                      {portfolio.earned_badges && portfolio.earned_badges.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[#B6DFC7] bg-[#F3FAF6] px-4 py-2.5 text-xs">
                          <span className="font-extrabold text-[#1D5C3B]">
                            {tx('已点亮具身智能徽章：', 'Insígnias de Robótica Conquistadas:', 'Earned Robotics Badges:', '已點亮具身智能徽章：')}
                          </span>
                          {portfolio.earned_badges.map((b) => (
                            <span
                              key={`${b.unit_id}_${b.badge_name}`}
                              className="inline-flex items-center gap-1 rounded-full bg-[#236B46] px-2.5 py-0.5 font-bold text-white"
                            >
                              {tDyn(b.badge_name)}
                              <span className="opacity-80">· {tUnit(b.unit_id, b.unit_title)}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 单元明细表 */}
                    <div className="overflow-x-auto rounded-2xl border border-[#E2E8F0]">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-[#EFF3F8] text-[#334155]">
                          <tr>
                            <th scope="col" className="px-4 py-2.5">{tx('单元', 'Unidade', 'Unit', '單元')}</th>
                            <th scope="col" className="px-3 py-2.5">{tx('最近作品', 'Último trabalho', 'Latest work', '最近作品')}</th>
                            <th scope="col" className="px-4 py-2.5">{tx('历次最佳', 'Melhor Resultado', 'Best Result', '歷次最佳')}</th>
                            <th scope="col" className="px-4 py-2.5">{tx('累计运行', 'Execuções', 'Total runs', '累計執行')}</th>
                            <th scope="col" className="px-4 py-2.5">{tx('原理测验 / 徽章', 'Quiz / Insígnia', 'Quiz / Badge', '原理測驗 / 徽章')}</th>
                            <th scope="col" className="px-4 py-2.5">{tx('自动得分（仅作参考）', 'Pontuação Auto (Ref.)', 'Auto Score (Ref.)', '自動得分（僅作參考）')}</th>
                            <th scope="col" className="px-4 py-2.5">{tx('教师评价', 'Avaliação Docente', 'Teacher Grade', '教師評價')}</th>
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
                              <td className="px-4 py-2.5 font-bold"><button type="button" className="text-left">{tUnit(u.unit_id, u.title)}</button></td>
                              <td className="whitespace-nowrap px-3 py-2.5">
                                {u.latest_work ? (
                                  <button type="button" className="inline-flex items-center gap-1 text-xs font-bold text-[#0E3386] hover:underline"
                                    onClick={() => {
                                      if (u.latest_work) ctx.setReviewTarget({ ...u.latest_work, student_no: portfolio.student_no });
                                    }}>
                                    <Eye className="h-3.5 w-3.5" />{workLabel(u.latest_work)}
                                  </button>
                                ) : '—'}
                              </td>
                              <td className="px-4 py-2.5">
                                {u.best_outcome === 'completed' && u.best_duration_s !== null
                                  ? tx(`完成 ${u.best_duration_s} 秒`, `Concluído em ${u.best_duration_s} s`, `Completed in ${u.best_duration_s}s`, `完成 ${u.best_duration_s} 秒`)
                                  : u.best_outcome
                                    ? tOutcome(u.best_outcome)
                                    : tx('未完成', 'Não concluído', 'Not Completed', '未完成')}
                              </td>
                              <td className="px-4 py-2.5">{u.run_count}</td>
                              <td className="px-4 py-2.5">
                                {u.quiz_passed && u.badge_name ? (
                                  <StatusPill tone="green">{tDyn(u.badge_name)}</StatusPill>
                                ) : u.quiz_total ? (
                                  <span className="text-xs font-semibold text-[#64748B]">
                                    {tx(`${u.quiz_correct ?? 0}/${u.quiz_total} 题`, `${u.quiz_correct ?? 0}/${u.quiz_total} certas`, `${u.quiz_correct ?? 0}/${u.quiz_total} correct`, `${u.quiz_correct ?? 0}/${u.quiz_total} 題`)}
                                  </span>
                                ) : (
                                  <span className="text-xs text-[#94A3B8]">—</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-[#475569]">{u.auto_score_ref ?? '—'}</td>
                              <td className="px-4 py-2.5">
                                <StatusPill tone={u.teacher_grade === 'excellent' ? 'green' : u.teacher_grade === 'good' ? 'blue' : 'neutral'}>
                                  {u.teacher_grade ? tGrade(u.teacher_grade) : tx('待评价', 'Por avaliar', 'Pending', '待評價')}
                                </StatusPill>
                              </td>
                            </tr>
                          ))}
                          {portfolio.units.length === 0 && (
                            <tr>
                              <td colSpan={7} className="px-4 py-8 text-center text-[#616E7C]">
                                {tx(
                                  '该生本学期暂无运行记录，仍可直接选择「巡检三个点位」录入评价。',
                                  'Sem registos de execução neste semestre. Ainda pode registar uma avaliação em "Patrulhar Três Pontos".',
                                  'No run history this semester. You can still record an evaluation directly for "Three-Point Patrol".',
                                  '該生本學期暫無執行記錄，仍可直接選擇「巡檢三個點位」錄入評價。',
                                )}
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
                            {tx('本课评价', 'Avaliação da Unidade', 'Unit Evaluation', '本課評價')}{' '}
                            {(() => {
                              const cur = portfolio.units.find((u) => u.unit_id === evalUnitId);
                              return cur ? tUnit(cur.unit_id, cur.title) : tUnit('BASE-XQ-03', '巡检三个点位');
                            })()}
                          </h3>
                          {(() => {
                            const list = rubricScores.length ? rubricScores : [{ weight: 1, grade: 'good' as RubricGrade }];
                            const sm = { excellent: 3, good: 2, keep_going: 1 };
                            const ws = list.reduce((a, b) => a + b.weight, 0);
                            const avg = ws > 0 ? list.reduce((a, b) => a + sm[b.grade] * b.weight, 0) / ws : 2;
                            const est = avg >= 2.55 ? 'excellent' : avg >= 1.65 ? 'good' : 'keep_going';
                            return (
                              <StatusPill tone={est === 'excellent' ? 'green' : est === 'good' ? 'blue' : 'orange'}>
                                {tx('加权总评：', 'Classificação Ponderada: ', 'Weighted Grade: ', '加權總評：')}{tGrade(est)}
                              </StatusPill>
                            );
                          })()}
                        </div>
                        <span className="text-xs text-[#475569]">
                          {tx(
                            '过程评价结论由任课教师自主评定，系统仅提供客观数据参考',
                            'A avaliação final é definida pelo professor; o sistema fornece apenas dados objetivos de apoio',
                            'Final formative evaluation is determined by the teacher; system metrics are for reference only',
                            '過程評價結論由任課教師自主評定，系統僅提供客觀數據參考',
                          )}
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
                              <span>{localizeRubricItem(row.item)}</span>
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
                                title={tx('调整该项量规权重', 'Ajustar o peso deste critério', 'Adjust weight for this criterion', '調整該項量規權重')}
                              />
                            </div>
                            <RubberSegment
                              aria-label={localizeRubricItem(row.item)}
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
                        placeholder={tx(
                          '请输入教师评语，例如：能通过单变量对比优化参数，路线规划清晰。',
                          'Escreva um comentário docente, ex.: Otimizou parâmetros um de cada vez com rota clara.',
                          'Enter teacher comments, e.g., Optimized parameters one variable at a time with clear path planning.',
                          '請輸入教師評語，例如：能透過單變數對比優化參數，路線規劃清晰。',
                        )}
                        className="mt-4 w-full yq-panel p-3 text-sm outline-none focus:border-[#0E3386]"
                      />

                      {/* 保存与导出按钮（对应线框图 W11）—— 作为卡片页脚，随卡片一起，不再独立成行 */}
                      <div className="yq-btn-group mt-4 flex flex-wrap items-center justify-end gap-3 border-t border-[#E2E8F0] pt-4">
                        <button
                          type="button"
                          disabled={portfolio.archived || saving}
                          onClick={async () => {
                            setSaving(true);
                            try {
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
                              notify(tx('教师评价已保存并同步到学习档案', 'Avaliação guardada e sincronizada com o portefólio', 'Evaluation saved and synced to portfolio', '教師評價已儲存並同步到學習檔案'));
                            } catch (err) {
                              if (!handleTeacherAuthErr(err)) {
                                notify(err instanceof Error ? err.message : tx('保存评价失败', 'Falha ao guardar avaliação', 'Failed to save evaluation', '儲存評價失敗'), 'warn');
                              }
                            } finally {
                              setSaving(false);
                            }
                          }}
                          className="yq-btn-primary rounded-xl bg-[#252C34] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#EA5B18] disabled:opacity-40 cursor-pointer"
                        >
                          {tx('保存评价', 'Guardar Avaliação', 'Save Evaluation', '儲存評價')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const fallbackRun = portfolio.timeline.find((it) => it.kind === 'run');
                            const targetUnitId = evalUnitId || fallbackRun?.unit_id || portfolio.units[0]?.unit_id || 'BASE-XQ-03';
                            const unitRow = portfolio.units.find((u) => u.unit_id === targetUnitId);
                            const unitRuns = portfolio.timeline.filter((it) => it.kind === 'run' && it.unit_id === targetUnitId);
                            const matchedRun =
                              unitRuns.find((r) => r.outcome === 'completed') ?? unitRuns[0] ?? (evalUnitId ? undefined : fallbackRun);
                            const catUnit = allCatalogUnits.find((c) => c.unit_id === targetUnitId);
                            const curClass = classes.find((c) => c.class_id === portfolio.class_id);
                            const rubricMap: Record<string, number> = {};
                            const gradeScore = (g: RubricGrade) => (g === 'excellent' ? 96 : g === 'good' ? 84 : 70);
                            for (const rs of rubricScores) rubricMap[rs.item] = gradeScore(rs.grade);
                            const rawOutcome = unitRow?.best_outcome ?? matchedRun?.outcome ?? 'draft';
                            const posterOutcome =
                              rawOutcome === 'completed'
                                ? 'completed'
                                : rawOutcome === 'collision'
                                  ? 'collision'
                                  : rawOutcome === 'timeout'
                                    ? 'timeout'
                                    : 'draft';
                            const resolvedScore =
                              typeof unitRow?.auto_score_ref === 'number'
                                ? unitRow.auto_score_ref
                                : typeof matchedRun?.auto_score === 'number'
                                  ? matchedRun.auto_score
                                  : posterOutcome === 'completed'
                                    ? 100
                                    : 0;
                            void import('../../utils/student-report').then(({ downloadStudentReportPng }) =>
                              downloadStudentReportPng({
                                schoolName: portfolio.school_name || tx('YQ Arena 具身智能教育实训平台', 'YQ Arena Plataforma de Robótica Incorporada', 'YQ Arena Embodied Robotics Platform', 'YQ Arena 具身智能教育實訓平台'),
                                className: curClass?.name ?? portfolio.class_name ?? '',
                                seatNo: unitRow?.latest_work?.seat_no ?? matchedRun?.seat_no ?? fallbackRun?.seat_no ?? 1,
                                studentNames: [portfolio.name],
                                unitId: targetUnitId,
                                unitTitle: tUnit(targetUnitId, unitRow?.title ?? catUnit?.title ?? matchedRun?.unit_title ?? targetUnitId),
                                sceneName: catUnit
                                  ? tScene(catUnit.scene_id, catUnit.scene_name)
                                  : unitRow?.scene_name
                                    ? tDyn(unitRow.scene_name)
                                    : tx('实训仿真场景', 'Cenário de Simulação', 'Simulation Scene', '實訓仿真場景'),
                                robotName: catUnit
                                  ? tRobot(catUnit.model_id).name
                                  : tx('具身智能机器人', 'Robô Incorporado', 'Embodied Robot', '具身智能機器人'),
                                outcome: posterOutcome,
                                durationS: unitRow?.best_duration_s ?? matchedRun?.duration_s ?? 0,
                                autoScore: resolvedScore,
                                attempts: unitRow?.run_count ?? unitRuns.length,
                                blockCount: catUnit?.whitelist?.length ?? 0,
                                teacherComment: evalComment,
                                rubricScores: rubricMap,
                              }),
                            );
                            notify(tx('已生成高清成果海报（PNG）', 'Cartaz de resultados PNG gerado', 'Generated HD achievement poster (PNG)', '已產生高清成果海報（PNG）'));
                          }}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#159957] bg-[#EDF9F2] px-4 py-2.5 text-sm font-bold text-[#156E42] hover:bg-[#dcf4e6] cursor-pointer"
                        >
                          <Download className="h-4 w-4" />
                          {tx('成果海报 PNG', 'Cartaz PNG', 'Poster PNG', '成果海報 PNG')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadApiFile(
                              `/api/v1/exports/portfolio/${encodeURIComponent(portfolio.student_no)}`,
                              'teacher',
                              `portfolio_${portfolio.student_no}.html`,
                              { openInNewTab: true },
                            ).catch((err) => {
                              if (!ctx.handleTeacherAuthErr(err)) {
                                ctx.notify(
                                  err instanceof Error ? err.message : tx('导出失败', 'Falha ao exportar', 'Export failed', '匯出失敗'),
                                  'warn',
                                );
                              }
                            })
                          }
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#252C34] bg-white px-5 py-2.5 text-sm font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                        >
                          <Printer className="h-4 w-4" />
                          {tx('导出 PDF 档案', 'Exportar Portefólio PDF', 'Export PDF Portfolio', '匯出 PDF 檔案')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadApiFile(
                              `/api/v1/exports/grades?class_id=${encodeURIComponent(portfolio.class_id)}&format=xlsx`,
                              'teacher',
                              'grades.xlsx',
                            ).catch((err) => {
                              if (!ctx.handleTeacherAuthErr(err)) {
                                ctx.notify(
                                  err instanceof Error ? err.message : tx('导出失败', 'Falha ao exportar', 'Export failed', '匯出失敗'),
                                  'warn',
                                );
                              }
                            })
                          }
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border-2 border-[#0E3386] bg-[#EAEFFA] px-5 py-2.5 text-sm font-bold text-[#0E3386] hover:bg-[#dce7fa] cursor-pointer"
                        >
                          <Download className="h-4 w-4" />
                          {tx('导出成绩 Excel', 'Exportar Notas Excel', 'Export Excel', '匯出成績 Excel')}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void downloadApiFile(
                              `/api/v1/exports/grades?class_id=${encodeURIComponent(portfolio.class_id)}&format=csv`,
                              'teacher',
                              'grades.csv',
                            ).catch((err) => {
                              if (!ctx.handleTeacherAuthErr(err)) {
                                ctx.notify(
                                  err instanceof Error ? err.message : tx('导出失败', 'Falha ao exportar', 'Export failed', '匯出失敗'),
                                  'warn',
                                );
                              }
                            })
                          }
                          className="yq-btn-secondary inline-flex items-center gap-1.5 yq-panel px-4 py-2.5 text-sm font-semibold text-[#334155] hover:bg-[#EFF3F8] cursor-pointer"
                        >
                          {tx('导出 CSV', 'Exportar CSV', 'Export CSV', '匯出 CSV')}
                        </button>
                      </div>
                    </div>

                    {/* 过程记录时间线（TE-15） */}
                    {portfolio.timeline.length > 0 && (
                      <div className="rounded-2xl border border-[#E2E8F0] p-4">
                        <h4 className="text-sm font-extrabold text-[#0F172A]">
                          {tx(
                            `过程记录时间线（最近 ${Math.min(10, portfolio.timeline.length)} 条）`,
                            `Cronologia de Atividades (últimos ${Math.min(10, portfolio.timeline.length)})`,
                            `Activity Timeline (Latest ${Math.min(10, portfolio.timeline.length)})`,
                            `過程記錄時間線（最近 ${Math.min(10, portfolio.timeline.length)} 條）`,
                          )}
                        </h4>
                        <div className="mt-2 divide-y divide-[#EFF3F8] text-xs">
                          {portfolio.timeline.slice(0, 10).map((it) => (
                            <div key={it.id} className="flex items-center justify-between py-2">
                              <span className="font-semibold text-[#0F172A]">
                                {it.kind === 'run'
                                  ? tx(`▶ 运行「${tUnit(it.unit_id, it.unit_title)}」`, `▶ Executou "${tUnit(it.unit_id, it.unit_title)}"`, `▶ Ran "${tUnit(it.unit_id, it.unit_title)}"`, `▶ 執行「${tUnit(it.unit_id, it.unit_title)}」`)
                                  : tx('✋ 发起举手求助', '✋ Pediu ajuda', '✋ Raised hand for help', '✋ 發起舉手求助')} ·{' '}
                                {tx(`${String(it.seat_no).padStart(2, '0')} 号座`, `Lugar ${String(it.seat_no).padStart(2, '0')}`, `Seat ${String(it.seat_no).padStart(2, '0')}`, `${String(it.seat_no).padStart(2, '0')} 號座`)}
                              </span>
                              <span className="inline-flex flex-wrap items-center gap-2 text-[#475569]">
                                {it.kind === 'run' && it.session_id && (
                                  <button type="button" className="font-bold text-[#0E3386] hover:underline"
                                    onClick={() => ctx.setReviewTarget({ session_id: it.session_id!, unit_id: it.unit_id,
                                      seat_no: it.seat_no, student_no: portfolio.student_no, run_id: it.id })}>
                                    {tx('回放', 'Rever', 'Replay', '回放')}
                                  </button>
                                )}
                                {it.kind === 'run'
                                  ? `${tOutcome(it.outcome)} · ${it.duration_s}s`
                                  : it.outcome === 'resolved'
                                    ? tx('已处理', 'Resolvido', 'Resolved', '已處理')
                                    : tx('待处理', 'Pendente', 'Pending', '待處理')} · {new Date(it.t).toLocaleString(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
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
