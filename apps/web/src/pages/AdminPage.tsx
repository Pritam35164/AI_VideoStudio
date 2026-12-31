import React, { useEffect, useState } from 'react';
import { ApiClientError, AuthUser, studioApi } from '../lib/api';

interface AdminPageProps {
  user: AuthUser | null;
  onCreditsUpdated: () => void;
}

export const AdminPage: React.FC<AdminPageProps> = ({ user, onCreditsUpdated }) => {
  const [overview, setOverview] = useState<{
    queue: { waiting: number; active: number; failed: number; completed: number; dlq: number };
    staleJobCount: number;
  } | null>(null);
  const [reconcileResult, setReconcileResult] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAdminOverview = async () => {
    setErrorBanner(null);
    try {
      const { data } = await studioApi.getAdminOverview();
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorBanner(err.status === 403 ? 'Only an admin can open this page.' : err.message);
      }
    }
  };

  useEffect(() => {
    loadAdminOverview();
  }, [user?.id]);

  const handleReconcile = async () => {
    setBusy(true);
    setErrorBanner(null);
    setReconcileResult(null);
    try {
      const { data } = await studioApi.triggerAdminReconcile(10);
      setReconcileResult(
        data.reconciliation.refunded_count === 0
          ? 'No stuck videos needed a refund.'
          : `Returned credits for ${data.reconciliation.refunded_count} stuck video(s).`
      );
      onCreditsUpdated();
      await loadAdminOverview();
    } catch (err) {
      if (err instanceof ApiClientError) setErrorBanner(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Admin</h1>
          <p className="mt-1 text-sm text-ink-600">Check video jobs and return credits if a job got stuck.</p>
        </div>
        <button type="button" onClick={loadAdminOverview} className="px-4 py-2 rounded-full bg-wash text-sm font-semibold">
          Refresh
        </button>
      </div>
      {errorBanner && <div className="p-4 rounded-2xl bg-pin-50 text-sm text-pin-500">{errorBanner}</div>}
      {overview && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Waiting', value: overview.queue.waiting },
              { label: 'Making', value: overview.queue.active },
              { label: 'Ready', value: overview.queue.completed },
              { label: 'Stuck', value: overview.staleJobCount },
            ].map((metric) => (
              <div key={metric.label} className="rounded-[20px] bg-panel border border-line-subtle p-4">
                <div className="text-sm text-ink-400">{metric.label}</div>
                <div className="text-2xl font-semibold tabular-nums mt-1">{metric.value}</div>
              </div>
            ))}
          </div>
          <div className="rounded-[24px] bg-panel border border-line-subtle p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">Return credits for stuck videos</h2>
              <p className="text-sm text-ink-600 mt-1">If a video has been waiting too long, this gives the credits back.</p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleReconcile}
              className="px-5 py-2.5 rounded-full bg-white text-black text-sm font-semibold disabled:opacity-50"
            >
              {busy ? 'Working...' : 'Return stuck credits'}
            </button>
          </div>
          {reconcileResult && (
            <div className="p-4 rounded-2xl bg-mint-50 text-sm text-mint-600">{reconcileResult}</div>
          )}
        </>
      )}
    </div>
  );
};
