import React, { useCallback, useEffect, useState } from 'react';
import {
  AuthUser,
  clearStoredSession,
  getStoredSession,
  saveStoredSession,
  studioApi,
} from './lib/api';
import { StudioShell } from './components/StudioShell';
import { Walkthrough, hasCompletedWalkthrough } from './components/Walkthrough';
import { AuthPage } from './pages/AuthPage';
import { StudioPage } from './pages/StudioPage';
import { CreatePage } from './pages/CreatePage';
import { JobDetailPage } from './pages/JobDetailPage';
import { CreditsPage } from './pages/CreditsPage';
import { CatalogPage } from './pages/CatalogPage';
import { AdminPage } from './pages/AdminPage';
import { HelpPage } from './pages/HelpPage';

function normalizePathname(rawPath: string): string {
  if (!rawPath || rawPath === '/') return '/studio';
  return rawPath;
}

export const App: React.FC = () => {
  const [user, setUser] = useState<AuthUser | null>(() => {
    const existing = getStoredSession();
    return existing ? existing.user : null;
  });
  const [currentPath, setCurrentPath] = useState<string>(() =>
    normalizePathname(window.location.pathname)
  );
  const [availableCredits, setAvailableCredits] = useState<number | null>(null);
  const [reservedCredits, setReservedCredits] = useState<number | null>(null);
  const [costPerGeneration, setCostPerGeneration] = useState<number>(10);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setCurrentPath(nextPath);
  }, []);

  useEffect(() => {
    const onPopState = () => setCurrentPath(normalizePathname(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshCredits = useCallback(async () => {
    const session = getStoredSession();
    if (!session) {
      setAvailableCredits(null);
      setReservedCredits(null);
      return;
    }
    try {
      const { data } = await studioApi.getCreditsBalance();
      setAvailableCredits(data.available);
      setReservedCredits(data.reserved);
      setCostPerGeneration(data.costPerGeneration);
    } catch {
      // Ignore if session expired
    }
  }, []);

  useEffect(() => {
    if (user) refreshCredits();
  }, [user, refreshCredits]);

  const handleAuthenticated = (token: string, authedUser: AuthUser) => {
    saveStoredSession(token, authedUser);
    setUser(authedUser);
    navigate('/studio');
    if (!hasCompletedWalkthrough()) setWalkthroughOpen(true);
  };

  const handleLogout = () => {
    clearStoredSession();
    setUser(null);
    setAvailableCredits(null);
    setReservedCredits(null);
    setWalkthroughOpen(false);
    navigate('/login');
  };

  const handleUseIdea = (brief: string) => {
    try {
      window.sessionStorage.setItem('edxso_prefill_brief', brief);
    } catch {
      // Ignore storage issues.
    }
    if (!user) {
      navigate('/login');
      return;
    }
    navigate('/create');
  };

  const renderRoute = () => {
    if (currentPath === '/catalog') {
      return <CatalogPage canCreate={Boolean(user)} onUseIdea={handleUseIdea} />;
    }
    if (currentPath === '/help') {
      return (
        <HelpPage
          onStartTour={() => setWalkthroughOpen(true)}
          onGoCreate={() => navigate(user ? '/create' : '/login')}
        />
      );
    }
    if (currentPath === '/login' || currentPath === '/signup') {
      return (
        <AuthPage
          mode={currentPath === '/signup' ? 'signup' : 'login'}
          onModeChange={(m) => navigate(m === 'signup' ? '/signup' : '/login')}
          onAuthenticated={handleAuthenticated}
        />
      );
    }
    if (!user) {
      return (
        <AuthPage
          mode="login"
          onModeChange={(m) => navigate(m === 'signup' ? '/signup' : '/login')}
          onAuthenticated={handleAuthenticated}
        />
      );
    }
    if (currentPath === '/create') {
      return (
        <CreatePage
          costPerGeneration={costPerGeneration}
          onCreditsUpdated={refreshCredits}
          onOpenJob={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)}
        />
      );
    }
    if (currentPath.startsWith('/jobs/')) {
      const jobId = decodeURIComponent(currentPath.slice('/jobs/'.length));
      return (
        <JobDetailPage
          jobId={jobId}
          onSelectJob={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)}
          onBackToStudio={() => navigate('/studio')}
          onCreditsUpdated={refreshCredits}
        />
      );
    }
    if (currentPath === '/credits') {
      return <CreditsPage onSelectJob={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)} />;
    }
    if (currentPath === '/admin') {
      return <AdminPage user={user} onCreditsUpdated={refreshCredits} />;
    }
    return (
      <StudioPage
        availableCredits={availableCredits}
        reservedCredits={reservedCredits}
        costPerGeneration={costPerGeneration}
        displayName={user.displayName}
        onOpenJob={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)}
        onCreate={(brief) => handleUseIdea(brief || '')}
        onOpenTemplates={() => navigate('/catalog')}
      />
    );
  };

  return (
    <>
      <StudioShell
        user={user}
        currentPath={currentPath}
        availableCredits={availableCredits}
        reservedCredits={reservedCredits}
        onNavigate={navigate}
        onLogout={handleLogout}
        onOpenHelp={() => setWalkthroughOpen(true)}
      >
        {renderRoute()}
      </StudioShell>
      <Walkthrough open={walkthroughOpen} onClose={() => setWalkthroughOpen(false)} />
    </>
  );
};
