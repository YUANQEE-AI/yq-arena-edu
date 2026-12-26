import React from 'react';
import {
  Delete,
  ChevronLeft,
  Film,
  ShieldCheck,
  Sliders,
  ZoomIn,
  CloudOff,
  CloudUpload,
  Scale,
  Rocket,
} from 'lucide-react';
import { type ErrorCode } from '@yq-edu/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { playTapSound } from '../../utils/sound';

import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  Bot,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Compass,
  Copy,
  Cpu,
  Download,
  Eye,
  Flag,
  Hand,
  HelpCircle,
  Lightbulb,
  Lock,
  Monitor,
  Navigation,
  Pause,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  ShieldAlert,
  Sparkles,
  StepForward,
  Target,
  Trash2,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  ERROR_CATALOG,
  formatErrorMessage,
  tOutcome,
  type DifficultyLevel,
  type Program,
  type RunRecord,
} from '@yq-edu/shared';
import type { SimExecutionResult } from '@yq-edu/sim-engine';
import { AppTopBar, SpeakButton, StatusPill } from '../../components/AppChrome';
import { AudioSettingsPopover } from '../../components/AudioSettingsPopover';
import { ToastBanner } from '../../components/ConfirmModal';
import { RubberSegment } from '../../components/RubberSegment';
import { SafetyMascotBanner } from '../../components/SafetyMascotBanner';
import { SeatSwipeCheckin } from '../../components/SeatSwipeCheckin';
import { Step, Stepper } from '../../components/Stepper';
import { playGentleRetrySound, playSuccessChord } from '../../utils/sound';
import { speakAuto, speakOffline, stopSpeaking } from '../../utils/tts';
import {
  formatClock,
  STUDENT_MASCOTS,
  WorkspaceModuleFallback,
} from './student-helpers';
import { useI18n } from '../../i18n';
import { ExitConfirmModal, PauseOverlay } from './StudentOverlays';
import type {
  CapturedPhoto,
  JoinResponse,
  SeatIdentifyResp,
  StudentScreen,
  StudentToast,
} from './student-types';

const ipCheerImg = STUDENT_MASCOTS.cheer;
const ipConfusedImg = STUDENT_MASCOTS.confused;
const ipEncourageImg = STUDENT_MASCOTS.encourage;
const ipGuideImg = STUDENT_MASCOTS.guide;
const ipInspectImg = STUDENT_MASCOTS.inspect;
const ipOopsImg = STUDENT_MASCOTS.oops;
const ipPassImg = STUDENT_MASCOTS.pass;
const ipWaitImg = STUDENT_MASCOTS.wait;


export interface StudentStartScreenProps {
  onGoHome: () => void;
  wsConnected: boolean;
  startError: string | null;
  demoMode: boolean;
  demoQuickLogin?: {
    enabled: boolean;
    student_class_code: string | null;
    student_seat_no: number;
  } | null;
  helpActive: boolean;
  toggleHelp: (opts?: { conflictAlert?: boolean }) => void;
  simSeatMac: string;
  setSimSeatMac: (v: string) => void;
  simMacManual: boolean;
  setSimMacManual: (v: boolean) => void;
  identify: SeatIdentifyResp | null;
  seatCapacity: number;
  claimingSeat: boolean;
  swipeResetKey?: number;
  refreshIdentify: (mac: string, manualOverride?: boolean) => Promise<void>;
  handleBrowserSeatClaim: (seatNo: number) => Promise<void>;
  joinSeat: (opts: { seatNo: number; classCode?: string; forceReclaim?: boolean }) => Promise<void>;
  setClassCodeInput: (v: string) => void;
  setCodeError: (v: string | null) => void;
  setCodeConflictSeat: (v: number | null) => void;
  setCodeStep: React.Dispatch<React.SetStateAction<number>>;
  setScreen: (s: StudentScreen) => void;
}

export const StudentStartScreen: React.FC<StudentStartScreenProps> = ({
  onGoHome,
  wsConnected,
  startError,
  demoMode,
  demoQuickLogin,
  helpActive,
  toggleHelp,
  simSeatMac,
  setSimSeatMac,
  simMacManual,
  setSimMacManual,
  identify,
  seatCapacity,
  claimingSeat,
  swipeResetKey,
  refreshIdentify,
  handleBrowserSeatClaim,
  joinSeat,
  setClassCodeInput,
  setCodeError,
  setCodeConflictSeat,
  setCodeStep,
  setScreen,
}) => {
    const { tx, tErr, tUnit, tDyn, messages } = useI18n();
    const activeSes = identify?.active_session;
    const seatNumStr = identify?.seat_no ? String(identify.seat_no).padStart(2, '0') : '--';
    return (
      <div className="flex h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel={messages.roles.student}
          connected={wsConnected && !startError}
          onGoHome={onGoHome}
          rightSlot={
            demoMode ? (
              <label className="flex items-center gap-1.5 text-xs text-[#475569]">
                <span>{tx('模拟机位:', 'Posto simulado:', 'Simulated seat:', '模擬機位:')}</span>
                <Select
                  value={simSeatMac}
                  onValueChange={(next) => {
                    setSimMacManual(true);
                    setSimSeatMac(next);
                  }}
                >
                  <SelectTrigger className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="00:1A:2B:07:01:07">{tx('07 号座（张同学 李同学）', 'Lugar 07 (Zhang · Li)', 'Seat 07 (Zhang & Li)')}</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:01">{tx('01 号座（王同学）', 'Lugar 01 (Wang)', 'Seat 01 (Wang)')}</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:02">{tx('02 号座（赵同学 钱同学）', 'Lugar 02 (Zhao · Qian)', 'Seat 02 (Zhao & Qian)')}</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:05">{tx('05 号座（吴同学）', 'Lugar 05 (Wu)', 'Seat 05 (Wu)')}</SelectItem>
                    <SelectItem value="00:1A:2B:07:01:13">{tx('19 号座（空座位）', 'Lugar 19 (Vazio)', 'Seat 19 (Empty)')}</SelectItem>
                    <SelectItem value="FF:FF:FF:00:00:99">{tx('未登记电脑（需班级码/认座）', 'PC não registado (código/lugar)', 'Unregistered PC (code/claim)', '未登記電腦（需班級碼/認座）')}</SelectItem>
                  </SelectContent>
                </Select>
              </label>
            ) : (
              <AudioSettingsPopover />
            )
          }
        />

        <div className="relative flex flex-1 flex-col items-center justify-center p-6">
          {/* 无学生或未开课时在右上角保留举手求助按钮 */}
          {!(activeSes && activeSes.has_students) && (
            <button
              type="button"
              onClick={() => void toggleHelp()}
              className={`student-btn absolute top-6 right-6 inline-flex items-center gap-2 rounded-2xl border-2 px-6 font-bold shadow-2xs transition cursor-pointer ${
                helpActive
                  ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                  : 'border-[#1E293B] bg-white text-[#0F172A] hover:bg-[#EFF3F8]'
              }`}
            >
              <Hand className="h-5 w-5" />
              {helpActive ? tx('已举手', 'Mão levantada', 'Hand Raised') : messages.student.raiseHand}
            </button>
          )}

          {activeSes && activeSes.has_students ? (
            <div className="flex w-full max-w-[780px] flex-col items-center text-center">
              <SeatSwipeCheckin
                seatNo={seatNumStr}
                planTitle={tDyn(activeSes.plan_title)}
                unitTitle={tUnit(activeSes.unit_id, activeSes.unit_title)}
                studentNames={activeSes.display_names}
                resetKey={swipeResetKey}
                onVerified={() => {
                  if (identify?.seat_no) {
                    void joinSeat({
                      seatNo: identify.seat_no,
                      classCode: demoQuickLogin?.student_class_code ?? undefined,
                      forceReclaim: demoQuickLogin?.enabled ? true : undefined,
                    });
                  }
                }}
              />
              {demoQuickLogin?.enabled && demoQuickLogin.student_class_code && identify?.seat_no && (
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      void joinSeat({
                        seatNo: identify.seat_no!,
                        classCode: demoQuickLogin.student_class_code!,
                        forceReclaim: true,
                      })
                    }
                    className="yq-btn-primary inline-flex min-h-[46px] items-center gap-2 rounded-2xl px-6 text-[15px] font-bold shadow-sm cursor-pointer"
                  >
                    <Rocket className="h-4 w-4" />
                    {tx(
                      `直接进入演示课堂（${seatNumStr} 号座 · 班级码 ${demoQuickLogin.student_class_code}）`,
                      `Entrar na Aula Demo (Lugar ${seatNumStr} · Código ${demoQuickLogin.student_class_code})`,
                      `Enter Demo Class Directly (Seat ${seatNumStr} · Code ${demoQuickLogin.student_class_code})`,
                      `直接進入示範課堂（${seatNumStr} 號座 · 班級碼 ${demoQuickLogin.student_class_code}）`,
                    )}
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => void toggleHelp()}
                className={`mt-3 inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-[14px] font-semibold transition cursor-pointer ${
                  helpActive
                    ? 'border-[#EA5B18] bg-[#FFF3EC] text-[#9A3412] help-beacon'
                    : 'border-transparent bg-transparent text-[#64748B] hover:border-[#CBD5E1] hover:bg-white hover:text-[#0F172A]'
                }`}
              >
                <Hand className="h-4 w-4 shrink-0" />
                {helpActive
                  ? tx('已举手 · 等老师过来', 'Mão levantada · Aguarda o professor', 'Hand raised · Wait for teacher')
                  : tx('不是我？举手求助', 'Não és tu? Pedir ajuda', 'Not you? Raise hand')}
              </button>
              {startError && (
                <div className="mt-4 rounded-xl bg-[#FFF3EC] px-4 py-2.5 text-[16px] font-bold text-[#9A3412]">
                  {startError}
                </div>
              )}
            </div>
          ) : (
            <div className="w-full max-w-[560px] rounded-[28px] border border-white bg-white px-10 py-14 text-center shadow-[0_26px_64px_-32px_rgba(15,23,42,0.26),0_2px_6px_-2px_rgba(15,23,42,0.05),0_0_0_1px_#E2E8F0]">
              {activeSes ? (
                <>
                  <img
                    src={ipWaitImg}
                    alt=""
                    aria-hidden="true"
                    width={368}
                    height={420}
                    decoding="async"
                    className="mx-auto mb-2 h-40 w-40 object-contain select-none"
                  />
                  <div className="text-[20px] font-semibold text-[#475569]">
                    {tDyn(activeSes.plan_title)} · {tUnit(activeSes.unit_id, activeSes.unit_title)}
                  </div>
                  <div className="mt-5 text-[58px] font-black leading-none tracking-tight text-[#0F172A]">
                    {tx(`${seatNumStr} 号座位`, `Lugar ${seatNumStr}`, `Seat ${seatNumStr}`)}
                  </div>
                  <div className="mt-8 rounded-2xl border-2 border-[#EA5B18]/50 bg-[#FFF3EC] p-5">
                    <div className="text-[22px] font-bold text-[#9A3412]">
                      {tErr('E105', 'student')}
                    </div>
                    <div className="mt-1 text-base text-[#7C2D12]">
                      {tx(
                        '本座位暂未安排学生，请举手告诉老师',
                        'Nenhum aluno atribuído a este lugar. Levanta a mão e avisa o professor.',
                        'No student is assigned to this seat yet. Raise your hand to tell the teacher.',
                      )}
                    </div>
                  </div>
                </>
              ) : identify && !identify.registered ? (
                identify.lab_seat_claim_mode ? (
                  <>
                    <img
                      src={ipGuideImg}
                      alt=""
                      aria-hidden="true"
                      width={369}
                      height={420}
                      decoding="async"
                      className="mx-auto mb-2 h-24 w-24 object-contain select-none"
                    />
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EAEFFA] px-3 py-1 text-xs font-bold text-[#0E3386]">
                      {tx('机房认座模式', 'Modo de Atribuição de Lugar', 'Lab Seat Claim Mode', '機房認座模式')}
                    </div>
                    <div className="mt-3 text-[26px] font-extrabold text-[#0F172A]">
                      {tx('请点一下你面前的座位号', 'Toca no número do teu lugar', 'Tap the seat number in front of you')}
                    </div>
                    <p className="mt-1.5 text-sm text-[#475569]">
                      {tx(
                        '点选后本机浏览器会记住座位号，下次直接进入',
                        'Este navegador guarda o teu lugar para entrares diretamente da próxima vez.',
                        'This browser will remember your seat number for next time.',
                      )}
                    </p>
                    <div className="mt-5 grid max-h-[260px] grid-cols-5 gap-2 overflow-y-auto pr-1 sm:grid-cols-9">
                      {Array.from({ length: seatCapacity }, (_, i) => i + 1).map((s) => (
                        <button
                          key={s}
                          type="button"
                          disabled={claimingSeat}
                          onClick={() => void handleBrowserSeatClaim(s)}
                          className="h-11 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-base font-extrabold text-[#0F172A] transition hover:border-[#EA5B18] hover:bg-[#FFF3EC] hover:text-[#EA5B18] disabled:opacity-45 cursor-pointer"
                        >
                          {String(s).padStart(2, '0')}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <img
                      src={ipGuideImg}
                      alt=""
                      aria-hidden="true"
                      width={369}
                      height={420}
                      decoding="async"
                      className="mx-auto mb-2 h-40 w-40 object-contain select-none"
                    />
                    <div className="text-[28px] font-extrabold text-[#0F172A]">
                      {tx('这台电脑还没绑定座位', 'Este computador ainda não tem lugar', 'This PC is not bound to a seat', '這台電腦還沒綁定座位')}
                    </div>
                    <p className="mt-3 text-[19px] text-[#475569]">
                      {tx(
                        '请点下面按钮，用老师给的 4 位班级码选座进入',
                        'Clica abaixo e usa o código de 4 dígitos do professor para entrar.',
                        'Click below and enter the 4-digit class code from your teacher.',
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setClassCodeInput(demoQuickLogin?.enabled && demoQuickLogin.student_class_code ? demoQuickLogin.student_class_code : '');
                        setCodeStep(1);
                        setCodeError(null);
                        setCodeConflictSeat(null);
                        void refreshIdentify(simSeatMac, simMacManual);
                        setScreen('code_entry');
                      }}
                      className="mt-8 inline-flex min-h-[60px] items-center justify-center rounded-2xl bg-[#EA5B18] px-10 text-[22px] font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                    >
                      {messages.student.enterByCode}
                    </button>
                  </>
                )
              ) : (
                <>
                  <img
                    src={ipWaitImg}
                    alt=""
                    aria-hidden="true"
                    width={368}
                    height={420}
                    decoding="async"
                    className="mx-auto mb-2 h-40 w-40 object-contain select-none"
                  />
                  <div className="text-[44px] font-black text-[#0F172A]">
                    {tx(`${seatNumStr} 号座位`, `Lugar ${seatNumStr}`, `Seat ${seatNumStr}`)}
                  </div>
                  <p className="mt-4 text-[20px] font-semibold text-[#475569]">
                    {startError ||
                      tx(
                        '等老师开课后，这里会自动出现开始按钮',
                        'Assim que o professor iniciar a aula, o botão de início aparecerá aqui.',
                        'Once the teacher starts class, the start button will appear here automatically.',
                      )}
                  </p>
                  <button
                    type="button"
                    onClick={() => void refreshIdentify(simSeatMac, simMacManual)}
                    className="student-btn mt-7 rounded-2xl border-2 border-[#E2E8F0] bg-[#F3F6FA] px-7 font-bold text-[#0F172A] hover:bg-[#EFF3F8] cursor-pointer"
                  >
                    {tx('再看一次', 'Verificar novamente', 'Check Again')}
                  </button>
                </>
              )}

              {startError && activeSes && (
                <div className="mt-5 rounded-xl bg-[#FFF3EC] px-4 py-3 text-[18px] font-bold text-[#9A3412]">
                  {startError}
                </div>
              )}
            </div>
          )}

          {/* 右下角用班级码进入（线框图 W01） */}
          <button
            type="button"
            onClick={() => {
              setClassCodeInput(demoQuickLogin?.enabled && demoQuickLogin.student_class_code ? demoQuickLogin.student_class_code : '');
              setCodeStep(1);
              setCodeError(null);
              setCodeConflictSeat(null);
              void refreshIdentify(simSeatMac, simMacManual);
              setScreen('code_entry');
            }}
            className="student-btn absolute right-6 bottom-6 rounded-2xl border-2 border-[#E2E8F0] bg-white px-6 font-bold text-[#334155] hover:border-[#0E3386] hover:text-[#0E3386] cursor-pointer"
          >
            {messages.student.enterByCode}
          </button>
        </div>
      </div>
    );
};
