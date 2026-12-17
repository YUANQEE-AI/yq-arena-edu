import React, { useEffect, useState } from 'react';
import { LandingPage } from './pages/LandingPage';
import { StudentFlow } from './pages/student/StudentFlow';
import { TeacherPortal } from './pages/teacher/TeacherPortal';
import { AdminPortal } from './pages/admin/AdminPortal';
import { DesktopOnlyGate } from './components/DesktopOnlyGate';
import { checkCurrentDesktopAccess, type DesktopGuardReason } from './utils/device-guard';

type AppRoute = 'landing' | 'student' | 'teacher' | 'admin' | 'wizard';

function readHashRoute(): AppRoute {
  const h = window.location.hash.replace(/^#\/?/, '').trim();
  if (h === 'student' || h === 'teacher' || h === 'admin' || h === 'wizard') return h;
  return 'landing';
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<AppRoute>(readHashRoute);
  const [studentLocked, setStudentLocked] = useState(false);
  const [desktopBlockReason, setDesktopBlockReason] = useState<DesktopGuardReason>(() =>
    checkCurrentDesktopAccess(),
  );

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

  if (route === 'student') {
    return (
      <StudentFlow
        onGoHome={() => navigate('landing')}
        onClassroomLockChange={setStudentLocked}
      />
    );
  }
  if (route === 'teacher') {
    return <TeacherPortal onGoHome={() => navigate('landing')} />;
  }
  if (route === 'admin') {
    return <AdminPortal onGoHome={() => navigate('landing')} />;
  }
  if (route === 'wizard') {
    return <AdminPortal startInWizard onGoHome={() => navigate('landing')} />;
  }
  return <LandingPage onSelectRole={(r) => navigate(r)} />;
};

export default App;
