import React, { useState } from 'react';
import { ApiClientError, AuthUser, studioApi } from '../lib/api';

interface AuthPageProps {
  mode: 'login' | 'signup';
  onModeChange: (mode: 'login' | 'signup') => void;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

const DEMO_ACCOUNTS = [
  { label: 'Teacher', email: 'user.a@example.test', password: 'SyntheticPassA!2026' },
  { label: 'Second teacher', email: 'user.b@example.test', password: 'SyntheticPassB!2026' },
  { label: 'Admin', email: 'admin.studio@example.test', password: 'SyntheticAdminPass!2026' },
];

export const AuthPage: React.FC<AuthPageProps> = ({
  mode,
  onModeChange,
  onAuthenticated,
}) => {
  const [email, setEmail] = useState('user.a@example.test');
  const [password, setPassword] = useState('SyntheticPassA!2026');
  const [displayName, setDisplayName] = useState('Classroom Teacher');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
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
        if (data.accessToken) onAuthenticated(data.accessToken, data.user);
        else onModeChange('login');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : 'Could not sign in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center">
      <div className="w-full max-w-md rounded-[28px] bg-panel border border-line-subtle shadow-pin p-6 sm:p-8 space-y-5">
        <div className="text-center space-y-2">
          <div className="mx-auto w-10 h-10 rounded-xl bg-white text-black font-bold flex items-center justify-center">
            E
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h1>
          <p className="text-sm text-ink-600">
            Sign in to make a short classroom video. Use a demo email ending in @example.test.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 p-1 bg-wash rounded-full">
          <button
            type="button"
            onClick={() => onModeChange('login')}
            className={`py-2 rounded-full text-sm font-semibold ${
              mode === 'login' ? 'bg-white text-black' : 'text-ink-600'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => onModeChange('signup')}
            className={`py-2 rounded-full text-sm font-semibold ${
              mode === 'signup' ? 'bg-white text-black' : 'text-ink-600'
            }`}
          >
            Sign up
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-2xl bg-pin-50 text-sm text-pin-500">{errorMsg}</div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'signup' && (
            <input
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              className="w-full px-4 py-3 rounded-2xl bg-wash border border-line-subtle"
            />
          )}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="teacher@example.test"
            className="w-full px-4 py-3 rounded-2xl bg-wash border border-line-subtle"
          />
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full px-4 py-3 rounded-2xl bg-wash border border-line-subtle"
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-full bg-white text-black text-sm font-semibold disabled:opacity-50"
          >
            {submitting ? 'Please wait...' : mode === 'login' ? 'Continue' : 'Create account'}
          </button>
        </form>

        <div className="grid grid-cols-3 gap-2">
          {DEMO_ACCOUNTS.map((account) => (
            <button
              key={account.email}
              type="button"
              onClick={() => {
                onModeChange('login');
                setEmail(account.email);
                setPassword(account.password);
                setErrorMsg(null);
              }}
              className="rounded-2xl bg-wash border border-line-subtle p-3 text-xs font-semibold"
            >
              {account.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
