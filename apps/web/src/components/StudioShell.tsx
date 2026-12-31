import React from 'react';
import { AuthUser } from '../lib/api';

interface StudioShellProps {
  user: AuthUser | null;
  currentPath: string;
  availableCredits: number | null;
  reservedCredits: number | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
  onOpenHelp: () => void;
  children: React.ReactNode;
}

export const StudioShell: React.FC<StudioShellProps> = ({
  user,
  currentPath,
  availableCredits,
  reservedCredits,
  onNavigate,
  onLogout,
  onOpenHelp,
  children,
}) => {
  const createItems = [
    { path: '/studio', label: 'Home', show: true },
    { path: '/create', label: 'Create video', show: Boolean(user) },
    { path: '/jobs', label: 'My videos', show: Boolean(user) },
  ].filter((item) => item.show);

  const libraryItems = [
    { path: '/catalog', label: 'Templates', show: true },
    { path: '/credits', label: 'Credits', show: Boolean(user) },
    { path: '/help', label: 'How to use', show: true },
    { path: '/admin', label: 'Admin', show: user?.role === 'admin' },
  ].filter((item) => item.show);

  const isActive = (path: string) => {
    if (path === '/jobs') {
      return currentPath === '/jobs' || currentPath.startsWith('/jobs/');
    }
    if (path === '/studio') {
      return currentPath === '/studio' || currentPath === '/';
    }
    return currentPath === path;
  };

  const NavButton = ({ path, label }: { path: string; label: string }) => (
    <button
      type="button"
      onClick={() => onNavigate(path === '/jobs' ? '/studio' : path)}
      className={`w-full text-left px-3 py-2 rounded-xl text-sm transition-colors ${
        isActive(path)
          ? 'bg-white/10 text-white font-semibold'
          : 'text-ink-600 hover:bg-white/5 hover:text-white'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="min-h-screen bg-canvas text-ink-950 flex">
      <aside className="hidden lg:flex w-[232px] shrink-0 flex-col border-r border-line-subtle bg-[#101012] px-3 py-4">
        <button
          type="button"
          onClick={() => onNavigate(user ? '/studio' : '/login')}
          className="flex items-center gap-2 px-2 mb-4"
        >
          <span className="w-8 h-8 rounded-xl bg-white text-black text-sm font-bold flex items-center justify-center">
            E
          </span>
          <span>
            <span className="block text-sm font-semibold">EDXSO Studio</span>
            <span className="block text-[11px] text-ink-400">Classroom videos</span>
          </span>
        </button>

        <div className="px-2 mb-4">
          <div className="rounded-xl bg-wash border border-line-subtle px-3 py-2 text-xs text-ink-400">
            Search projects
          </div>
        </div>

        <div className="space-y-4 flex-1">
          <div>
            <div className="px-3 mb-1 text-[10px] uppercase tracking-wider text-ink-400">
              Create
            </div>
            {createItems.map((item) => (
              <NavButton key={item.path} path={item.path} label={item.label} />
            ))}
          </div>
          <div>
            <div className="px-3 mb-1 text-[10px] uppercase tracking-wider text-ink-400">
              Library
            </div>
            {libraryItems.map((item) => (
              <NavButton key={item.path} path={item.path} label={item.label} />
            ))}
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-line-subtle bg-panel p-3">
          <div className="text-xs text-ink-400">Credits left</div>
          <div className="text-lg font-semibold tabular-nums mt-0.5">
            {user ? availableCredits ?? '—' : '—'}
          </div>
          {(reservedCredits ?? 0) > 0 && (
            <div className="text-[11px] text-amber-600 mt-1">
              {reservedCredits} on hold
            </div>
          )}
          <button
            type="button"
            onClick={onOpenHelp}
            className="mt-3 w-full py-2 rounded-xl bg-white text-black text-xs font-semibold"
          >
            Take the tour
          </button>
        </div>

        {user && (
          <div className="mt-3 px-2 flex items-center justify-between">
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">
                {user.displayName}
              </div>
              <div className="text-[11px] text-ink-400 truncate">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="text-[11px] text-ink-400 hover:text-white"
            >
              Sign out
            </button>
          </div>
        )}
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 border-b border-line-subtle px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 lg:hidden">
            <span className="w-8 h-8 rounded-xl bg-white text-black text-sm font-bold flex items-center justify-center">
              E
            </span>
            <span className="font-semibold">EDXSO Studio</span>
          </div>
          <div className="hidden lg:flex items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => onNavigate('/studio')}
              className={`px-3 py-1.5 rounded-lg ${
                currentPath === '/studio' ? 'bg-white/10 text-white' : 'text-ink-600'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => onNavigate(user ? '/create' : '/login')}
              className={`px-3 py-1.5 rounded-lg ${
                currentPath === '/create' ? 'bg-white/10 text-white' : 'text-ink-600'
              }`}
            >
              Create
            </button>
          </div>
          <div className="flex items-center gap-2">
            {user && (
              <button
                type="button"
                onClick={() => onNavigate('/credits')}
                className="px-3 py-1.5 rounded-full bg-wash border border-line-subtle text-xs font-semibold tabular-nums"
              >
                {availableCredits ?? '—'} credits
              </button>
            )}
            {user ? (
              <button
                type="button"
                onClick={onLogout}
                className="lg:hidden px-3 py-1.5 rounded-full bg-wash text-xs font-semibold"
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('/login')}
                className="px-3 py-1.5 rounded-full bg-white text-black text-xs font-semibold"
              >
                Sign in
              </button>
            )}
          </div>
        </header>

        <div className="lg:hidden px-4 py-2 flex gap-2 overflow-x-auto border-b border-line-subtle">
          {[...createItems, ...libraryItems].map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() =>
                onNavigate(item.path === '/jobs' ? '/studio' : item.path)
              }
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold ${
                isActive(item.path) ? 'bg-white text-black' : 'bg-wash text-ink-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 overflow-auto overflow-x-hidden p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
};
