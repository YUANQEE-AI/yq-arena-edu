import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { LandingPage } from './pages/LandingPage';
import { DesktopOnlyGate } from './components/DesktopOnlyGate';
import { DemoWatermarkOverlay } from './components/DemoWatermarkOverlay';
import { DesktopDownloadToast, DesktopStatusBar, DesktopTitleBar } from './components/DesktopShell';
import { apiRequest, getDesktopBridge, isDesktopClient, type DesktopEdition } from './api/client';
import { checkCurrentDesktopAccess, type DesktopGuardReason } from './utils/device-guard';
import { useI18n, type I18nKey } from './i18n';

const StudentConnectionPage = React.lazy(() =>
  import('./pages/StudentConnectionPage').then((m) => ({ default: m.StudentConnectionPage })),
);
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

const RouteFallback: React.FC<{ dark?: boolean }> = ({ dark = false }) => {
  const { t } = useI18n();
  return (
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
      <span className="text-sm font-semibold">{t('common.loading')}</span>
    </div>
  );
};

type AppRoute = 'landing' | 'student' | 'teacher' | 'admin' | 'wizard' | 'showcase';

function routeForEdition(route: AppRoute, edition?: DesktopEdition): AppRoute {
  if (edition === 'student' && route !== 'student') return 'landing';
  if (edition === 'teacher' && route === 'student') return 'landing';
  return route;
}

function mapSegmentToRoute(seg: string): AppRoute | null {
  const s = seg.toLowerCase();
  if (s === 'pupil' || s === 'student') return 'student';
  if (s === 'teacher') return 'teacher';
  if (s === 'admin') return 'admin';
  if (s === 'wizard') return 'wizard';
  if (s === 'showcase') return 'showcase';
  return null;
}

function routeToPath(route: AppRoute): string {
  switch (route) {
    case 'student':
      return '/pupil';
    case 'teacher':
      return '/teacher';
    case 'admin':
      return '/admin';
    case 'wizard':
      return '/wizard';
    case 'showcase':
      return '/showcase';
    default:
      return '/';
  }
}

function readCurrentRoute(): AppRoute {
  // 1. Clean path-based routing (/pupil, /teacher, /admin, /showcase, /wizard)
  const pathSeg = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] ?? '';
  const fromPath = mapSegmentToRoute(pathSeg);
  if (fromPath) return fromPath;

  // 2. Fallback to hash routing (local file:// & legacy links)
  const hashSeg = window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/')[0].trim();
  const fromHash = mapSegmentToRoute(hashSeg);
  if (fromHash) return fromHash;

  return 'landing';
}

const ROUTE_TITLE_KEYS: Record<AppRoute, I18nKey> = {
  landing: 'title.landing',
  student: 'title.student',
  teacher: 'title.teacher',
  admin: 'title.admin',
  wizard: 'title.wizard',
  showcase: 'title.showcase',
};

export const App: React.FC = () => {
  const { t, tx, tDyn } = useI18n();
  const edition = getDesktopBridge()?.edition;
  const [route, setRoute] = useState<AppRoute>(() => routeForEdition(readCurrentRoute(), edition));
  const [studentAutoConnect, setStudentAutoConnect] = useState(true);
  const [studentLocked, setStudentLocked] = useState(false);
  const [watermarkInfo, setWatermarkInfo] = useState<{ isDemo: boolean; raw: string | null }>({
    isDemo: false,
    raw: null,
  });
  const [winMaximized, setWinMaximized] = useState(false);
  const desktopMode = isDesktopClient();
  const [desktopBlockReason, setDesktopBlockReason] = useState<DesktopGuardReason>(() =>
    checkCurrentDesktopAccess(),
  );

  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    void desktop.isWindowMaximized?.().then((m) => setWinMaximized(Boolean(m))).catch(() => {});
    const offMax = desktop.onWindowMaximizedChange?.((m) => setWinMaximized(m));
    return () => {
      offMax?.();
    };
  }, []);

  useEffect(() => {
    document.title = edition === 'student' && route === 'landing'
      ? t('title.studentConnect')
      : t(ROUTE_TITLE_KEYS[route]);
  }, [route, edition, t]);

  const refreshWatermark = useCallback(async () => {
    try {
      const info = await apiRequest<{
        license_type?: string;
        watermark_text?: string | null;
      }>('/api/v1/discovery', { allowWhenSimOffline: true, priority: 'low' });
      setWatermarkInfo({
        isDemo: info.license_type === 'demo',
        raw: info.watermark_text?.trim() || null,
      });
    } catch {
      // Keep previous watermark state when briefly offline
    }
  }, []);

  const watermarkText =
    watermarkInfo.raw && watermarkInfo.raw !== '元启具身 · 试点专用'
      ? tDyn(watermarkInfo.raw)
      : watermarkInfo.isDemo || watermarkInfo.raw === '元启具身 · 试点专用'
        ? tx('元启具身 · 试点专用', 'YuanQee · Apenas Piloto', 'YuanQee · Pilot Demo Only', '元啟具身 · 試點專用')
        : null;

  useEffect(() => {
    void refreshWatermark();
    const onRefresh = () => void refreshWatermark();
    window.addEventListener('yq:license-updated', onRefresh);
    window.addEventListener('yq:server-changed', onRefresh);
    return () => {
      window.removeEventListener('yq:license-updated', onRefresh);
      window.removeEventListener('yq:server-changed', onRefresh);
    };
  }, [refreshWatermark, route]);

  useEffect(() => {
    const onRouteChange = () => {
      const next = routeForEdition(readCurrentRoute(), edition);
      if (studentLocked && next !== 'student') {
        if (window.location.protocol !== 'file:') {
          window.history.replaceState({}, '', '/pupil');
        } else {
          window.location.hash = '#/pupil';
        }
        setRoute('student');
        return;
      }
      setRoute(next);
    };
    let resizeRaf = 0;
    const onViewportChange = () => {
      if (resizeRaf) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0;
        setDesktopBlockReason(checkCurrentDesktopAccess());
      });
    };
    window.addEventListener('popstate', onRouteChange);
    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('orientationchange', onViewportChange);
    return () => {
      if (resizeRaf) window.cancelAnimationFrame(resizeRaf);
      window.removeEventListener('popstate', onRouteChange);
      window.removeEventListener('hashchange', onRouteChange);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('orientationchange', onViewportChange);
    };
  }, [edition, studentLocked]);

  if (desktopBlockReason) {
    return <DesktopOnlyGate reason={desktopBlockReason} />;
  }

  const navigate = (next: AppRoute) => {
    next = routeForEdition(next, edition);
    if (studentLocked && next !== 'student') return;
    if (next !== 'student') setStudentLocked(false);
    setRoute(next);
    if (window.location.protocol !== 'file:') {
      const targetPath = routeToPath(next);
      if (window.location.pathname !== targetPath || window.location.hash) {
        window.history.pushState({}, '', targetPath);
      }
    } else {
      window.location.hash = next === 'landing' ? '' : `#/${next === 'student' ? 'pupil' : next}`;
    }
  };

  let page: React.ReactNode;
  if (route === 'student') {
    page = (
      <StudentFlow
        onGoHome={() => {
          setStudentAutoConnect(false);
          navigate('landing');
        }}
        onClassroomLockChange={setStudentLocked}
      />
    );
  } else if (route === 'teacher') {
    page = <TeacherPortal onGoHome={() => navigate('landing')} />;
  } else if (route === 'admin') {
    page = <AdminPortal onGoHome={() => navigate('landing')} onGoTeacher={() => navigate('teacher')} />;
  } else if (route === 'wizard') {
    page = <AdminPortal startInWizard onGoHome={() => navigate('landing')} onGoTeacher={() => navigate('teacher')} />;
  } else if (route === 'showcase') {
    page = <ShowcaseDashboard onGoHome={() => navigate('landing')} />;
  } else if (edition === 'student') {
    page = <StudentConnectionPage autoEnter={studentAutoConnect} onEnter={() => navigate('student')} />;
  } else {
    page = <LandingPage onSelectRole={(r) => navigate(r)} />;
  }

  if (desktopMode) {
    return (
      <div
        className={`flex h-screen flex-col overflow-hidden bg-[#F3F6FA] ${
          winMaximized || studentLocked ? '' : 'border border-[#CBD5E1]'
        }`}
      >
        <DesktopTitleBar
          route={route}
          maximized={winMaximized}
          onMaximizedChange={setWinMaximized}
          hidden={studentLocked}
        />
        <div className="yq-desktop-viewport relative min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={<RouteFallback dark={route === 'showcase'} />}>{page}</Suspense>
        </div>
        <DesktopStatusBar route={route} hidden={studentLocked} />
        <DesktopDownloadToast hidden={studentLocked} />
        <DemoWatermarkOverlay text={watermarkText} dark={route === 'showcase'} />
      </div>
    );
  }

  return (
    <>
      <Suspense fallback={<RouteFallback dark={route === 'showcase'} />}>{page}</Suspense>
      <DemoWatermarkOverlay text={watermarkText} dark={route === 'showcase'} />
    </>
  );
};

export default App;
