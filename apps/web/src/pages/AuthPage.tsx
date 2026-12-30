import React, { useState } from 'react';
import { ApiClientError, AuthUser, studioApi } from '../lib/api';

interface AuthPageProps {
  mode: 'login' | 'signup';
  onModeChange: (mode: 'login' | 'signup') => void;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

const SYNTHETIC_PERSONAS = [
  {
    label: 'User A (Creator)',
    email: 'user.a@example.test',
    password: 'SyntheticPassA!2026',
    roleTag: 'user',
    accent: 'border-cobalt-600 text-cobalt-700 bg-cobalt-50',
  },
  {
    label: 'User B (IDOR Test Peer)',
    email: 'user.b@example.test',
    password: 'SyntheticPassB!2026',
    roleTag: 'user',
    accent: 'border-amber-600 text-amber-700 bg-amber-50',
  },
  {
    label: 'Studio Admin (SRE / Reconcile)',
    email: 'admin.studio@example.test',
    password: 'SyntheticAdminPass!2026',
    roleTag: 'admin',
    accent: 'border-signal-600 text-signal-600 bg-signal-50',
  },
];

export const AuthPage: React.FC<AuthPageProps> = ({
  mode,
  onModeChange,
  onAuthenticated,
}) => {
  const [email, setEmail] = useState('user.a@example.test');
  const [password, setPassword] = useState('SyntheticPassA!2026');
  const [displayName, setDisplayName] = useState('Synthetic Educator');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorReqId, setErrorReqId] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setErrorReqId(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const { data } = await studioApi.login(email.trim(), password);
        onAuthenticated(data.accessToken, data.user);
      } else {
        const { data } = await studioApi.signup(
          email.trim(),
          password,
          displayName.trim()
        );
        if (data.accessToken) {
          onAuthenticated(data.accessToken, data.user);
        } else {
          onModeChange('login');
        }
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
        setErrorReqId(err.requestId);
      } else {
        setErrorMsg('Authentication request failed. Check API connectivity.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Column: Auth Form */}
      <div className="lg:col-span-7 bg-surface border border-line-subtle rounded-sm p-6">
        <div className="flex items-center justify-between border-b border-line-subtle pb-4 mb-5">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-cobalt-600 font-semibold">
              IDENTITY & ACCESS CONTROL
            </div>
            <h1 className="text-lg font-semibold text-ink-950 mt-0.5">
              {mode === 'login'
                ? 'Sign in to EDXSO Video Workbench'
                : 'Register Synthetic Studio Account'}
            </h1>
          </div>
          <div className="flex border border-line-subtle rounded-sm overflow-hidden text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                onModeChange('login');
              }}
              className={`px-3 py-1.5 ${
                mode === 'login'
                  ? 'bg-ink-950 text-surface'
                  : 'bg-canvas text-ink-600 hover:text-ink-950'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                onModeChange('signup');
              }}
              className={`px-3 py-1.5 ${
                mode === 'signup'
                  ? 'bg-cobalt-600 text-surface'
                  : 'bg-canvas text-ink-600 hover:text-ink-950'
              }`}
            >
              Sign up
            </button>
          </div>
        </div>

        {/* Synthetic-Only Safety Notice */}
        <div className="mb-5 p-3 rounded-sm bg-amber-50 border border-amber-100 text-xs text-ink-800 flex items-start gap-2.5">
          <span className="font-mono font-semibold text-amber-700 shrink-0">
            [SYNTHETIC ONLY]
          </span>
          <span>
            This sandbox enforces <code className="font-mono">*.example.test</code>{' '}
            identities at the Zod schema layer. Never enter personal emails or real
            credentials.
          </span>
        </div>

        {errorMsg && (
          <div className="mb-5 p-3 rounded-sm bg-signal-50 border border-signal-100 text-xs text-ink-950 space-y-1">
            <div className="font-semibold text-signal-600">
              Authentication Rejected
            </div>
            <div>{errorMsg}</div>
            {errorReqId && (
              <div className="font-mono text-[11px] text-ink-600">
                request_id: {errorReqId}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'signup' && (
            <div>
              <label className="block text-xs font-medium text-ink-800 mb-1">
                Display Name
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-canvas border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
                placeholder="e.g., Grade 6 Science Lead"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-ink-800 mb-1">
              Synthetic Email (<code className="font-mono">@example.test</code>)
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
              placeholder="educator.name@example.test"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-800 mb-1">
              Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-canvas border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
            />
          </div>

          <div className="pt-2 flex items-center justify-between">
            <span className="text-[11px] font-mono text-ink-600">
              RBAC role is resolved server-side from{' '}
              <code className="text-ink-950">profiles.role</code>
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-sm bg-cobalt-600 hover:bg-cobalt-700 disabled:opacity-50 text-surface text-xs font-semibold tracking-wide transition-colors"
            >
              {submitting
                ? 'Verifying...'
                : mode === 'login'
                ? 'Enter Studio Workbench'
                : 'Create Synthetic Account'}
            </button>
          </div>
        </form>
      </div>

      {/* Right Column: Reviewer Persona Switcher */}
      <div className="lg:col-span-5 bg-surface border border-line-subtle rounded-sm p-5 space-y-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-ink-400">
            REVIEWER QUICK-FILL
          </div>
          <h2 className="text-sm font-semibold text-ink-950 mt-0.5">
            Pre-Seeded Verification Personas
          </h2>
          <p className="text-xs text-ink-600 mt-1 leading-relaxed">
            Select a synthetic persona to populate credentials and test RBAC,
            atomic credit reservations, or cross-account IDOR protection.
          </p>
        </div>

        <div className="space-y-2.5">
          {SYNTHETIC_PERSONAS.map((persona) => (
            <button
              key={persona.email}
              type="button"
              onClick={() => {
                onModeChange('login');
                setEmail(persona.email);
                setPassword(persona.password);
                setErrorMsg(null);
              }}
              className="w-full text-left p-3 rounded-sm border border-line-subtle hover:border-ink-950 bg-canvas transition-colors group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-950 group-hover:text-cobalt-600">
                  {persona.label}
                </span>
                <span
                  className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded-sm border ${persona.accent}`}
                >
                  {persona.roleTag}
                </span>
              </div>
              <div className="mt-1 font-mono text-xs text-ink-600">
                {persona.email}
              </div>
            </button>
          ))}
        </div>

        <div className="pt-3 border-t border-line-subtle text-[11px] text-ink-600 space-y-1">
          <div className="font-mono font-semibold text-ink-950">
            SECURITY CONTROLS ON THIS ROUTE
          </div>
          <ul className="list-disc list-inside space-y-0.5">
            <li>Rate-limited at Nginx edge & Express middleware</li>
            <li>Strict Zod schema rejects extra role/balance fields</li>
            <li>Failed logins increment Prometheus auth_failures_total</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
