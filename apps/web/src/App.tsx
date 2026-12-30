import React, { useCallback, useEffect, useState } from 'react';
import {
  AuthUser,
  clearStoredSession,
  getStoredSession,
  saveStoredSession,
  studioApi,
} from './lib/api';
import { StudioShell } from './components/StudioShell';
import { AuthPage } from './pages/AuthPage';
import { StudioPage } from './pages/StudioPage';
import { JobDetailPage } from './pages/JobDetailPage';
import { CreditsPage } from './pages/CreditsPage';
import { CatalogPage } from './pages/CatalogPage';
import { AdminPage } from './pages/AdminPage';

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

  const navigate = useCallback((nextPath: string) => {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setCurrentPath(nextPath);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(normalizePathname(window.location.pathname));
    };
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
    if (user) {
      refreshCredits();
    }
  }, [user, refreshCredits]);

  const handleAuthenticated = (token: string, authedUser: AuthUser) => {
    saveStoredSession(token, authedUser);
    setUser(authedUser);
    navigate('/studio');
  };

  const handleLogout = () => {
    clearStoredSession();
    setUser(null);
    setAvailableCredits(null);
    setReservedCredits(null);
    navigate('/login');
  };

  const renderRoute = () => {
    if (currentPath === '/catalog') {
      return <CatalogPage />;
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
      return (
        <CreditsPage
          onSelectJob={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)}
        />
      );
    }

    if (currentPath === '/admin') {
      return <AdminPage user={user} onCreditsUpdated={refreshCredits} />;
    }

    return (
      <StudioPage
        availableCredits={availableCredits}
        reservedCredits={reservedCredits}
        costPerGeneration={costPerGeneration}
        onCreditsUpdated={refreshCredits}
        onOpenJob={(id) => navigate(`/jobs/${encodeURIComponent(id)}`)}
      />
    );
  };

  return (
    <StudioShell
      user={user}
      currentPath={currentPath}
      availableCredits={availableCredits}
      reservedCredits={reservedCredits}
      onNavigate={navigate}
      onLogout={handleLogout}
    >
      {renderRoute()}
    </StudioShell>
  );
};
