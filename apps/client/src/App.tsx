import React, { useEffect, useState } from 'react';
import { LandingPage } from './pages/LandingPage';
import { StudentFlow } from './pages/student/StudentFlow';
import { TeacherPortal } from './pages/teacher/TeacherPortal';
import { AdminPortal } from './pages/admin/AdminPortal';

type AppRoute = 'landing' | 'student' | 'teacher' | 'admin' | 'wizard';

function readHashRoute(): AppRoute {
  const h = window.location.hash.replace(/^#\/?/, '').trim();
  if (h === 'student' || h === 'teacher' || h === 'admin' || h === 'wizard') return h;
  return 'landing';
}

export const App: React.FC = () => {
  const [route, setRoute] = useState<AppRoute>(readHashRoute);

  useEffect(() => {
    const onHash = () => setRoute(readHashRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = (next: AppRoute) => {
    setRoute(next);
    window.location.hash = next === 'landing' ? '' : `#/${next}`;
  };

  if (route === 'student') {
    return <StudentFlow onGoHome={() => navigate('landing')} />;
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
