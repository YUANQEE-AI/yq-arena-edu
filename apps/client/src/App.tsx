import React, { useCallback, useEffect, useState } from 'react';
import { LandingPage } from './pages/LandingPage';
import { StudentFlow } from './pages/student/StudentFlow';
import { TeacherPortal } from './pages/teacher/TeacherPortal';
import { AdminPortal } from './pages/admin/AdminPortal';
import { ShowcaseDashboard } from './pages/ShowcaseDashboard';
import { DesktopOnlyGate } from './components/DesktopOnlyGate';
import { DemoWatermarkOverlay } from './components/DemoWatermarkOverlay';
import { apiRequest } from './api/client';
import { checkCurrentDesktopAccess, type DesktopGuardReason } from './utils/device-guard';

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
      const wm = info.license_type === 'demo' ? (info.watermark_text || '元启具身 · 演示专用') : (info.watermark_text || null);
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
    page = <AdminPortal onGoHome={() => navigate('landing')} />;
  } else if (route === 'wizard') {
    page = <AdminPortal startInWizard onGoHome={() => navigate('landing')} />;
  } else if (route === 'showcase') {
    page = <ShowcaseDashboard onGoHome={() => navigate('landing')} />;
  } else {
    page = <LandingPage onSelectRole={(r) => navigate(r)} />;
  }

  return (
    <>
      {page}
      <DemoWatermarkOverlay text={watermarkText} dark={route === 'showcase'} />
    </>
  );
};

export default App;
