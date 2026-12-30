import React from 'react';
import { AuthUser } from '../lib/api';
import { publicConfig } from '../lib/env';

interface StudioShellProps {
  user: AuthUser | null;
  currentPath: string;
  availableCredits: number | null;
  reservedCredits: number | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export const StudioShell: React.FC<StudioShellProps> = ({
  user,
  currentPath,
  availableCredits,
  reservedCredits,
  onNavigate,
  onLogout,
  children,
}) => {
  const navItems = [
    {
      path: '/studio',
      label: 'Ad Cut Workbench',
      tag: '01',
      requiresAuth: true,
      adminOnly: false,
    },
    {
      path: '/credits',
      label: 'Credit Ledger',
      tag: '02',
      requiresAuth: true,
      adminOnly: false,
    },
    {
      path: '/catalog',
      label: 'Reference Catalog',
      tag: '03',
      requiresAuth: false,
      adminOnly: false,
    },
    {
      path: '/admin',
      label: 'Queue & Reconcile',
      tag: '04',
      requiresAuth: true,
      adminOnly: true,
    },
  ].filter((item) => {
    if (item.adminOnly && user?.role !== 'admin') return false;
    return true;
  });

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink-950">
      {/* Top Operational Telemetry Strip */}
      <header className="h-14 bg-surface border-b border-line-subtle px-5 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => onNavigate(user ? '/studio' : '/login')}
            className="flex items-center gap-2.5 text-left group"
          >
            <span className="w-6 h-6 rounded-sm bg-ink-950 text-surface font-mono text-xs font-semibold flex items-center justify-center tracking-tight group-hover:bg-cobalt-600 transition-colors">
              EX
            </span>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm tracking-tight text-ink-950">
                  EDXSO Studio
                </span>
                <span className="text-[11px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-sm bg-cobalt-50 text-cobalt-700 border border-cobalt-100">
                  K-12 Video Lab
                </span>
              </div>
            </div>
          </button>

          <div className="hidden md:flex items-center gap-2 pl-4 border-l border-line-subtle text-xs font-mono text-ink-600">
            <span className="w-2 h-2 rounded-full bg-mint-600" />
            <span>EDGE ROUTE:</span>
            <code className="px-1.5 py-0.5 bg-canvas border border-line-subtle rounded-sm text-ink-950">
              {publicConfig.apiBaseUrl}
            </code>
          </div>
        </div>

        {/* Right Side: Credit Meter & Identity */}
        <div className="flex items-center gap-3">
          {user && (
            <div className="flex items-center bg-canvas border border-line-subtle rounded-sm px-3 py-1 gap-3 text-xs">
              <div>
                <span className="text-ink-600 mr-1.5">Available</span>
                <span className="font-mono font-semibold tabular-nums text-ink-950">
                  {availableCredits ?? '—'} CR
                </span>
              </div>
              <span className="text-line-strong">|</span>
              <div>
                <span className="text-ink-600 mr-1.5">Reserved Hold</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    (reservedCredits ?? 0) > 0
                      ? 'text-signal-600'
                      : 'text-ink-600'
                  }`}
                >
                  {reservedCredits ?? 0} CR
                </span>
              </div>
            </div>
          )}

          {user ? (
            <div className="flex items-center gap-2.5 pl-2 border-l border-line-subtle">
              <div className="text-right hidden sm:block">
                <div className="text-xs font-medium text-ink-950 leading-none">
                  {user.email}
                </div>
                <div className="mt-1 flex items-center justify-end gap-1">
                  <span
                    className={`font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.2 rounded-sm border ${
                      user.role === 'admin'
                        ? 'bg-signal-50 text-signal-600 border-signal-100 font-semibold'
                        : 'bg-canvas text-ink-600 border-line-subtle'
                    }`}
                  >
                    ROLE: {user.role}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="text-xs font-medium px-2.5 py-1.5 rounded-sm border border-line-subtle bg-surface hover:bg-canvas text-ink-800 transition-colors"
              >
                Sign out
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('/login')}
                className={`text-xs font-medium px-3 py-1.5 rounded-sm border transition-colors ${
                  currentPath === '/login'
                    ? 'bg-ink-950 text-surface border-ink-950'
                    : 'bg-surface text-ink-800 border-line-subtle hover:bg-canvas'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/signup')}
                className={`text-xs font-medium px-3 py-1.5 rounded-sm border transition-colors ${
                  currentPath === '/signup'
                    ? 'bg-cobalt-600 text-surface border-cobalt-600'
                    : 'bg-cobalt-50 text-cobalt-700 border-cobalt-100 hover:bg-cobalt-100'
                }`}
              >
                Synthetic Signup
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Workspace Container */}
      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Left Architectural Navigation Rail */}
        <aside className="lg:w-60 bg-surface border-b lg:border-b-0 lg:border-r border-line-subtle flex flex-col justify-between shrink-0">
          <nav className="p-3 space-y-1">
            <div className="px-2.5 py-1.5 text-[11px] font-mono uppercase tracking-wider text-ink-400">
              Production Surfaces
            </div>
            {navItems.map((item) => {
              const isActive =
                currentPath === item.path ||
                (item.path === '/studio' && currentPath.startsWith('/jobs/'));
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => onNavigate(item.path)}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-sm text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-cobalt-600 text-surface'
                      : 'text-ink-800 hover:bg-canvas'
                  }`}
                >
                  <span>{item.label}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      isActive ? 'text-cobalt-100' : 'text-ink-400'
                    }`}
                  >
                    {item.tag}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Bottom Trust-Boundary Callout */}
          <div className="hidden lg:block p-3 m-3 bg-canvas border border-line-subtle rounded-sm text-[11px] text-ink-600 space-y-1.5">
            <div className="flex items-center justify-between font-mono text-ink-950 font-semibold">
              <span>TRUST BOUNDARY</span>
              <span className="text-mint-600">ENFORCED</span>
            </div>
            <p className="leading-relaxed">
              Prompts, scene rubrics, and service-role keys execute strictly inside{' '}
              <code className="font-mono text-ink-950">apps/worker</code>. Client
              renders use short-lived signed URLs.
            </p>
          </div>
        </aside>

        {/* Active Route Viewport */}
        <main className="flex-1 p-5 lg:p-7 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
