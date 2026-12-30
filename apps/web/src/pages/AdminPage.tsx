import React, { useEffect, useState } from 'react';
import { ApiClientError, AuthUser, studioApi } from '../lib/api';

interface AdminPageProps {
  user: AuthUser | null;
  onCreditsUpdated: () => void;
}

export const AdminPage: React.FC<AdminPageProps> = ({
  user,
  onCreditsUpdated,
}) => {
  const [overview, setOverview] = useState<{
    queue: {
      waiting: number;
      active: number;
      failed: number;
      completed: number;
      dlq: number;
      workerLastHeartbeatEpochSec: number;
    };
    workerHeartbeatAgeSeconds: number | null;
    jobsByStatus: Record<string, number>;
    staleJobCount: number;
    recentAuditLogs: Array<{
      id: string;
      actor_user_id: string;
      actor_role: string;
      action: string;
      request_id: string | null;
      metadata: Record<string, unknown>;
      created_at: string;
    }>;
  } | null>(null);

  const [ttlMinutes, setTtlMinutes] = useState<number>(10);
  const [reconcileResult, setReconcileResult] = useState<{
    refunded_count: number;
    ttl_minutes: number;
    cutoff: string;
    requestId: string;
  } | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    status: number;
    code: string;
    message: string;
    requestId: string | null;
  } | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  const loadAdminOverview = async () => {
    setErrorBanner(null);
    try {
      const { data } = await studioApi.getAdminOverview();
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorBanner({
          status: err.status,
          code: err.code,
          message: err.message,
          requestId: err.requestId,
        });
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
      const { data } = await studioApi.triggerAdminReconcile(ttlMinutes);
      setReconcileResult({
        ...data.reconciliation,
        requestId: data.requestId,
      });
      onCreditsUpdated();
      await loadAdminOverview();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorBanner({
          status: err.status,
          code: err.code,
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line-subtle pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-signal-600 font-semibold">
            RBAC PRIVILEGED CONSOLE // ADMIN ONLY
          </div>
          <h1 className="text-xl font-semibold text-ink-950 mt-0.5">
            Queue Operations & Abandoned-Job Credit Reconciliation
          </h1>
        </div>
        <button
          type="button"
          onClick={loadAdminOverview}
          className="px-3 py-1.5 rounded-sm bg-surface border border-line-subtle hover:border-ink-950 text-xs font-mono text-ink-800"
        >
          Refresh Telemetry
        </button>
      </div>

      {errorBanner && (
        <div className="p-5 rounded-sm bg-signal-50 border border-signal-100 space-y-1.5">
          <div className="font-mono text-xs font-semibold text-signal-600">
            HTTP {errorBanner.status} // {errorBanner.code.toUpperCase()}
          </div>
          <div className="text-sm text-ink-950 font-medium">
            {errorBanner.message}
          </div>
          {errorBanner.requestId && (
            <div className="font-mono text-xs text-ink-600">
              request_id: {errorBanner.requestId}
            </div>
          )}
        </div>
      )}

      {overview && (
        <>
          {/* Queue & Worker Heartbeat Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            {[
              {
                label: 'Waiting',
                value: overview.queue.waiting,
                tone: 'text-ink-950',
              },
              {
                label: 'Active',
                value: overview.queue.active,
                tone: 'text-cobalt-600',
              },
              {
                label: 'Completed',
                value: overview.queue.completed,
                tone: 'text-mint-700',
              },
              {
                label: 'Failed',
                value: overview.queue.failed,
                tone: 'text-signal-600',
              },
              {
                label: 'DLQ Depth',
                value: overview.queue.dlq,
                tone: 'text-signal-600',
              },
              {
                label: 'Stale Reserved',
                value: overview.staleJobCount,
                tone:
                  overview.staleJobCount > 0
                    ? 'text-amber-700'
                    : 'text-ink-950',
              },
            ].map((metric) => (
              <div
                key={metric.label}
                className="bg-surface border border-line-subtle rounded-sm p-4"
              >
                <div className="text-[10px] font-mono uppercase text-ink-600">
                  {metric.label}
                </div>
                <div
                  className={`text-xl font-mono font-semibold tabular-nums mt-1 ${metric.tone}`}
                >
                  {metric.value}
                </div>
              </div>
            ))}
          </div>

          {/* Reconciliation Trigger Panel */}
          <div className="bg-surface border border-line-subtle rounded-sm p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-ink-950">
                  Abandoned-Job Credit Reconciliation Sweeper (
                  <code className="font-mono text-xs">
                    POST /api/admin/reconcile
                  </code>
                  )
                </h2>
                <p className="text-xs text-ink-600 mt-0.5">
                  Finds jobs stuck in <code className="font-mono">queued</code> or{' '}
                  <code className="font-mono">processing</code> older than TTL
                  with no active BullMQ lock, transitions them to{' '}
                  <code className="font-mono">abandoned_refunded</code>, and
                  returns reserved credits atomically.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <label className="text-xs font-mono text-ink-600">
                  TTL (min):
                </label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={ttlMinutes}
                  onChange={(e) =>
                    setTtlMinutes(Math.max(1, Number(e.target.value) || 10))
                  }
                  className="w-16 px-2 py-1.5 text-xs font-mono bg-canvas border border-line-subtle rounded-sm"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleReconcile}
                  className="px-4 py-2 rounded-sm bg-cobalt-600 hover:bg-cobalt-700 disabled:opacity-50 text-surface text-xs font-semibold transition-colors"
                >
                  {busy ? 'Sweeping...' : 'Run Reconciliation Sweep'}
                </button>
              </div>
            </div>

            {reconcileResult && (
              <div className="p-3.5 rounded-sm bg-mint-50 border border-mint-100 text-xs font-mono text-ink-950 flex items-center justify-between">
                <span>
                  Reconciled & refunded{' '}
                  <strong>{reconcileResult.refunded_count}</strong> stale jobs
                  (cutoff: {new Date(reconcileResult.cutoff).toLocaleTimeString()}
                  )
                </span>
                <span className="text-ink-600">
                  req_id: {reconcileResult.requestId}
                </span>
              </div>
            )}
          </div>

          {/* Audit Logs Feed */}
          <div className="bg-surface border border-line-subtle rounded-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line-subtle flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-950">
                Privileged Admin Audit Trail ({overview.recentAuditLogs.length})
              </span>
              <span className="text-[11px] font-mono text-ink-400">
                Worker Heartbeat Age:{' '}
                {overview.workerHeartbeatAgeSeconds !== null
                  ? `${overview.workerHeartbeatAgeSeconds}s ago`
                  : 'in-process / standby'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-canvas border-b border-line-subtle font-mono text-[11px] text-ink-600 uppercase">
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Action</th>
                    <th className="py-2.5 px-4">Actor Role</th>
                    <th className="py-2.5 px-4">Request ID</th>
                    <th className="py-2.5 px-4">Metadata</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {overview.recentAuditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-ink-600 whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-ink-950">
                        {log.action}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-signal-600 uppercase">
                        {log.actor_role}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-ink-600">
                        {log.request_id || '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-ink-800">
                        {JSON.stringify(log.metadata)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
