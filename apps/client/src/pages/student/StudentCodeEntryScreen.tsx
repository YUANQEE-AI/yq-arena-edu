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
import { SceneIllustration } from '../../components/SceneIllustration';
import { SeatSwipeCheckin } from '../../components/SeatSwipeCheckin';
import { Step, Stepper } from '../../components/Stepper';
import { playGentleRetrySound, playSuccessChord } from '../../utils/sound';
import { speakAuto, speakOffline, stopSpeaking } from '../../utils/tts';
import {
  downloadStudentReportPng,
  openPrintableStudentReport,
  type StudentReportData,
} from '../../utils/student-report';
import {
  formatClock,
  STUDENT_MASCOTS,
  WorkspaceModuleFallback,
} from './student-helpers';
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


export interface StudentCodeEntryScreenProps {
  onGoHome: () => void;
  wsConnected: boolean;
  helpActive: boolean;
  toggleHelp: () => void;
  identify: SeatIdentifyResp | null;
  ctx: JoinResponse | null;
  seatCapacity: number;
  occupiedSeats: number[];
  classCodeInput: string;
  setClassCodeInput: React.Dispatch<React.SetStateAction<string>>;
  codeError: string | null;
  setCodeError: (v: string | null) => void;
  codeConflictSeat: number | null;
  setCodeConflictSeat: (v: number | null) => void;
  codeStep: number;
  setCodeStep: React.Dispatch<React.SetStateAction<number>>;
  pickedSeat: number;
  setPickedSeat: (v: number) => void;
  lockCountdown: number;
  joinSeat: (opts: { seatNo: number; classCode?: string; forceReclaim?: boolean }) => Promise<void>;
  setScreen: (s: StudentScreen) => void;
}

export const StudentCodeEntryScreen: React.FC<StudentCodeEntryScreenProps> = ({
  onGoHome,
  wsConnected,
  helpActive,
  toggleHelp,
  identify,
  ctx,
  seatCapacity,
  occupiedSeats,
  classCodeInput,
  setClassCodeInput,
  codeError,
  setCodeError,
  codeConflictSeat,
  setCodeConflictSeat,
  codeStep,
  setCodeStep,
  pickedSeat,
  setPickedSeat,
  lockCountdown,
  joinSeat,
  setScreen,
}) => {
    const codeReady = classCodeInput.length === 4;
    const seatLabel = String(pickedSeat).padStart(2, '0');
    const canNextFrom1 = codeReady && lockCountdown === 0;
    const canSubmit = codeReady && lockCountdown === 0;
    const pressDigit = (d: string) => {
      if (classCodeInput.length >= 4 || lockCountdown > 0) return;
      playTapSound();
      setCodeError(null);
      setClassCodeInput((prev) => prev + d);
    };
    const isFinalStep = codeStep === 3;

    return (
      <div className="flex h-screen flex-col yq-page-canvas">
        <AppTopBar
          roleLabel="学生端 · 班级码进入"
          onGoHome={() => setScreen('start')}
          rightSlot={<AudioSettingsPopover />}
        />
        <div className="mx-auto flex w-full max-w-[820px] flex-1 flex-col items-center justify-center p-4 sm:p-6">
          <Stepper
            step={codeStep}
            onStepChange={(next) => {
              setCodeError(null);
              setCodeStep(next);
            }}
            indicator="numbers"
            orientation="horizontal"
            transition="slide"
            width={740}
            radius={26}
            frame
            linear
            disableStepIndicators={false}
            showFooter
            theme="light"
            accentColor={isFinalStep ? '#EA5B18' : '#0F172A'}
            backButtonText="上一步"
            nextButtonText={codeStep === 1 ? '下一步：选座位' : '下一步：确认'}
            completeButtonText={`进入 ${seatLabel} 号座位`}
            nextButtonProps={{
              disabled: codeStep === 1 ? !canNextFrom1 : isFinalStep ? !canSubmit : false,
              onClick: isFinalStep
                ? (ev) => {
                    ev.preventDefault();
                    void joinSeat({
                      seatNo: pickedSeat,
                      classCode: classCodeInput,
                      forceReclaim: false,
                    });
                  }
                : undefined,
            }}
          >
            <Step title="输入班级码">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[22px] font-black text-[#0F172A]">点老师给的 4 位数字</h2>
                    <p className="mt-1 text-sm text-[#64748B]">填满 4 位后点右下角继续</p>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold tabular-nums ${
                      codeReady ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#64748B]'
                    }`}
                  >
                    {codeReady ? '已填好' : `${classCodeInput.length} / 4`}
                  </span>
                </div>

                <div className="mt-5 flex gap-3">
                  {[0, 1, 2, 3].map((i) => {
                    const ch = classCodeInput[i];
                    const isCursor = !codeReady && i === classCodeInput.length;
                    return (
                      <div
                        key={i}
                        className={`flex h-16 flex-1 items-center justify-center rounded-2xl border-2 font-mono text-[32px] font-black tabular-nums transition-all ${
                          ch
                            ? 'border-[#0F172A] bg-[#F8FAFC] text-[#0F172A]'
                            : isCursor
                              ? 'border-[#0F172A] bg-white text-[#0F172A] shadow-[0_0_0_4px_rgba(15,23,42,0.08)]'
                              : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8]'
                        }`}
                      >
                        {ch ?? (isCursor ? <span className="h-6 w-0.5 animate-pulse rounded-full bg-[#0F172A]" /> : '·')}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 grid grid-cols-3 gap-2.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => pressDigit(d)}
                      disabled={lockCountdown > 0}
                      className="h-14 rounded-2xl border border-[#CBD5E1] bg-white text-[24px] font-extrabold text-[#0F172A] shadow-[0_2px_0_#E2E8F0] transition hover:border-[#0F172A] hover:bg-[#F8FAFC] active:translate-y-[2px] active:shadow-none disabled:opacity-40 cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setClassCodeInput('');
                      setCodeError(null);
                    }}
                    className="h-14 rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] text-[17px] font-bold text-[#475569] transition hover:bg-[#E2E8F0] active:translate-y-[1px] cursor-pointer"
                  >
                    重输
                  </button>
                  <button
                    type="button"
                    onClick={() => pressDigit('0')}
                    disabled={lockCountdown > 0}
                    className="h-14 rounded-2xl border border-[#CBD5E1] bg-white text-[24px] font-extrabold text-[#0F172A] shadow-[0_2px_0_#E2E8F0] transition hover:border-[#0F172A] hover:bg-[#F8FAFC] active:translate-y-[2px] active:shadow-none disabled:opacity-40 cursor-pointer"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClassCodeInput((s) => s.slice(0, -1));
                      setCodeError(null);
                    }}
                    className="flex h-14 items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9] text-[#475569] transition hover:bg-[#E2E8F0] active:translate-y-[1px] cursor-pointer"
                    aria-label="退格"
                  >
                    <Delete className="h-6 w-6" />
                  </button>
                </div>
              </div>
            </Step>

            <Step title="选择座位">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[20px] font-black text-[#0F172A]">
                      选你的座位号（共 {seatCapacity} 座）
                    </h2>
                    <p className="mt-0.5 text-xs text-[#64748B]">看一眼桌面编号再点选 · 标有「已占」的座位如系本人换机，可继续点选并在下一步接管</p>
                  </div>
                  <span className="rounded-full bg-[#F1F5F9] px-3 py-1 font-mono text-xs font-bold text-[#475569] tabular-nums">
                    班级码 {classCodeInput || '----'}
                  </span>
                </div>

                <div
                  className={`mt-4 grid gap-2 ${
                    seatCapacity > 45
                      ? 'max-h-[320px] grid-cols-5 overflow-y-auto pr-1 sm:grid-cols-9'
                      : 'grid-cols-5 sm:grid-cols-9'
                  }`}
                >
                  {Array.from({ length: seatCapacity }, (_, i) => i + 1).map((s) => {
                    const active = pickedSeat === s;
                    const occupied = occupiedSeats.includes(s) && s !== identify?.seat_no;
                    return (
                      <button
                        key={s}
                        type="button"
                        title={
                          occupied
                            ? `${String(s).padStart(2, '0')} 号座已有同学入座（换机可点选并在下一步确认接管）`
                            : `选择 ${String(s).padStart(2, '0')} 号座`
                        }
                        onClick={() => {
                          playTapSound();
                          setPickedSeat(s);
                          setCodeError(null);
                          setCodeConflictSeat(null);
                        }}
                        className={`relative flex h-12 flex-col items-center justify-center rounded-xl border font-mono text-[17px] font-extrabold tabular-nums transition active:translate-y-[1px] cursor-pointer ${
                          active
                            ? 'border-[#0F172A] bg-[#0F172A] text-white shadow-sm'
                            : occupied
                              ? 'border-[#F4C4AC] bg-[#FFF7F2] text-[#9A3412] hover:border-[#EA5B18]'
                              : 'border-[#CBD5E1] bg-white text-[#0F172A] shadow-[0_2px_0_#E2E8F0] hover:border-[#0F172A] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <span className="leading-none">{String(s).padStart(2, '0')}</span>
                        {occupied && (
                          <span
                            className={`mt-0.5 text-[9px] font-sans font-bold leading-none ${
                              active ? 'text-[#FDBA74]' : 'text-[#EA5B18]'
                            }`}
                          >
                            已占
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </Step>

            <Step title="确认进入">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs">
                <h2 className="text-[22px] font-black text-[#0F172A]">确认你的入座信息</h2>
                <p className="mt-1 text-sm text-[#64748B]">核对无误后点击下方按钮进入课堂</p>

                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center">
                    <div className="text-xs font-bold tracking-wider text-[#64748B]">班级码</div>
                    <div className="mt-2 font-mono text-[32px] font-black tracking-[0.14em] text-[#0F172A] tabular-nums">
                      {classCodeInput || '----'}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-center">
                    <div className="text-xs font-bold tracking-wider text-[#64748B]">座位号</div>
                    <div className="mt-2 font-mono text-[32px] font-black text-[#0F172A] tabular-nums">
                      {seatLabel}
                    </div>
                  </div>
                </div>

                {codeError && (
                  <div className="mt-4 rounded-2xl border border-[#F4C4AC] bg-[#FFF3EC] px-4 py-3 text-[15px] font-bold text-[#9A3412]">
                    <div>
                      {codeError}
                      {lockCountdown > 0 && `（${lockCountdown} 秒）`}
                    </div>
                    {codeConflictSeat === pickedSeat && (
                      <div className="yq-btn-group mt-2.5 flex flex-wrap gap-2 text-sm">
                        <button
                          type="button"
                          onClick={() => void toggleHelp()}
                          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl border border-[#EA5B18] bg-white px-3 py-1.5 font-bold text-[#9A3412] hover:bg-[#FFF3EC] cursor-pointer"
                        >
                          <Hand className="h-4 w-4" />
                          {helpActive ? '已举手' : '举手求助'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void joinSeat({
                              seatNo: pickedSeat,
                              classCode: classCodeInput,
                              forceReclaim: true,
                            })
                          }
                          className="yq-btn-primary inline-flex items-center gap-1.5 rounded-xl bg-[#EA5B18] px-3.5 py-1.5 font-bold text-white hover:bg-[#D44D0F] cursor-pointer"
                        >
                          是我换了电脑，接管 {seatLabel} 号座
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Step>
          </Stepper>

          <button
            type="button"
            onClick={() => setScreen('start')}
            className="mt-5 rounded-full px-4 py-1.5 text-sm font-semibold text-[#64748B] transition hover:bg-white hover:text-[#0F172A] cursor-pointer"
          >
            ← 返回刷卡页
          </button>
        </div>
      </div>
    );
};
