import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { LandingPage } from './pages/LandingPage';
import { DesktopOnlyGate } from './components/DesktopOnlyGate';
import { DemoWatermarkOverlay } from './components/DemoWatermarkOverlay';
import { apiRequest } from './api/client';
import { checkCurrentDesktopAccess, type DesktopGuardReason } from './utils/device-guard';

const StudentFlow = React.lazy(() =>
  import('./pages/student/StudentFlow').then((m) => ({ default: m.StudentFlow })),
);
const TeacherPortal = React.lazy(() =>
  import('./pages/teacher/TeacherPortal').then((m) => ({ default: m.TeacherPortal })),
);
const AdminPortal = React.lazy(() =>
  import('./pages/admin/AdminPortal').then((m) => ({ default: m.AdminPortal })),
);
const ShowcaseDashboard = React.lazy(() =>
  import('./pages/ShowcaseDashboard').then((m) => ({ default: m.ShowcaseDashboard })),
);

const RouteFallback: React.FC<{ dark?: boolean }> = ({ dark = false }) => (
  <div
    className={`flex h-screen w-full flex-col items-center justify-center gap-3 ${
      dark ? 'bg-[#070B0E] text-slate-300' : 'bg-[#F3F6FA] text-[#475569]'
    }`}
  >
    <div
      className={`h-8 w-8 animate-spin rounded-full border-[3px] border-t-transparent ${
        dark ? 'border-sky-400' : 'border-[#0E3386]'
      }`}
    />
    <span className="text-sm font-semibold">正在载入实训模块...</span>
  </div>
);

type AppRoute = 'landing' | 'student' | 'teacher' | 'admin' | 'wizard' | 'showcase';

function readHashRoute(): AppRoute {
  const h = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
  if (h === 'student' || h === 'teacher' || h === 'admin' || h === 'wizard' || h === 'showcase') return h;
  return 'landing';
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<AppRoute>(readHashRoute);
  const [studentLocked, setStudentLocked] = useState(false);
  const [watermarkText, setWatermarkText] = useState<string | null>(null);
  const [desktopBlockReason, setDesktopBlockReason] = useState<DesktopGuardReason>(() =>
    checkCurrentDesktopAccess(),
  );

  const refreshWatermark = useCallback(async () => {
    try {
      const info = await apiRequest<{
        license_type?: string;
        watermark_text?: string | null;
      }>('/api/v1/discovery', { allowWhenSimOffline: true });
      const wm = info.license_type === 'demo' ? (info.watermark_text || '元启具身 · 测试专用') : (info.watermark_text || null);
      setWatermarkText(wm);
    } catch {
      // Keep previous watermark state when briefly offline
    }
  }, []);

  useEffect(() => {
    void refreshWatermark();
    const onLicUpdated = () => void refreshWatermark();
    window.addEventListener('yq:license-updated', onLicUpdated);
    return () => window.removeEventListener('yq:license-updated', onLicUpdated);
  }, [refreshWatermark, route]);

  useEffect(() => {
    const onHash = () => {
      const next = readHashRoute();
      if (studentLocked && next !== 'student') {
        window.location.hash = '#/student';
        setRoute('student');
        return;
      }
      setRoute(next);
    };
    const onViewportChange = () => setDesktopBlockReason(checkCurrentDesktopAccess());
    window.addEventListener('hashchange', onHash);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('orientationchange', onViewportChange);
    };
  }, [studentLocked]);

  if (desktopBlockReason) {
    return <DesktopOnlyGate reason={desktopBlockReason} />;
  }

  const navigate = (next: AppRoute) => {
    if (studentLocked && next !== 'student') return;
    if (next !== 'student') setStudentLocked(false);
    setRoute(next);
    window.location.hash = next === 'landing' ? '' : `#/${next}`;
  };

  let page: React.ReactNode;
  if (route === 'student') {
    page = (
      <StudentFlow
        onGoHome={() => navigate('landing')}
        onClassroomLockChange={setStudentLocked}
      />
    );
  } else if (route === 'teacher') {
    page = <TeacherPortal onGoHome={() => navigate('landing')} />;
  } else if (route === 'admin') {
    page = (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#F3F6FA] via-[#EDF2F9] to-[#E7EEF7] p-6">
        <div className="w-full max-w-lg rounded-3xl border border-white/80 bg-white/90 p-8 shadow-xl backdrop-blur-md">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#EAEFFA] px-3 py-1 text-xs font-bold text-[#0E3386]">
            多单位集中授权架构升级
          </div>
          <h1 className="mt-4 text-2xl font-black text-[#0F172A]">管理员入口已独立迁移</h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[#475569]">
            本校机位登记、学生数据合规清理、本校加密备份与远程协助已整合至「教师端 → 机房运维」；全区多校系统授权、点卡与课程包统一签发已独立部署至总部多单位管理后台（edu.arena.yuanqee.cn）。
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a
              href="https://edu.arena.yuanqee.cn/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center rounded-xl bg-[#0E3386] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#1742A4]"
            >
              前往总部多单位管理后台
            </a>
            <button
              type="button"
              onClick={() => navigate('teacher')}
              className="rounded-xl border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-bold text-[#0F172A] transition hover:bg-[#F8FAFC] cursor-pointer"
            >
              进入教师端机房运维
            </button>
            <button
              type="button"
              onClick={() => navigate('landing')}
              className="rounded-xl px-4 py-2.5 text-sm font-semibold text-[#64748B] transition hover:text-[#0F172A] cursor-pointer"
            >
              返回首页
            </button>
          </div>
        </div>
      </div>
    );
  } else if (route === 'wizard') {
    page = <AdminPortal startInWizard onGoHome={() => navigate('landing')} />;
  } else if (route === 'showcase') {
    page = <ShowcaseDashboard onGoHome={() => navigate('landing')} />;
  } else {
    page = <LandingPage onSelectRole={(r) => navigate(r)} />;
  }

  return (
    <>
      <Suspense fallback={<RouteFallback dark={route === 'showcase'} />}>{page}</Suspense>
      <DemoWatermarkOverlay text={watermarkText} dark={route === 'showcase'} />
    </>
  );
};

export default App;
