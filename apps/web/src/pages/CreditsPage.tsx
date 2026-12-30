import React, { useEffect, useState } from 'react';
import { CreditLedgerEntry, studioApi } from '../lib/api';

interface CreditsPageProps {
  onSelectJob: (jobId: string) => void;
}

export const CreditsPage: React.FC<CreditsPageProps> = ({ onSelectJob }) => {
  const [available, setAvailable] = useState<number>(0);
  const [reserved, setReserved] = useState<number>(0);
  const [costPerGeneration, setCostPerGeneration] = useState<number>(10);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [ledger, setLedger] = useState<CreditLedgerEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const loadLedger = async () => {
    setLoading(true);
    try {
      const { data } = await studioApi.getCreditsBalance();
      setAvailable(data.available);
      setReserved(data.reserved);
      setCostPerGeneration(data.costPerGeneration);
      setUpdatedAt(data.updatedAt);
      setLedger(data.ledger);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLedger();
  }, []);

  const badgeStyle = (type: CreditLedgerEntry['entry_type']) => {
    switch (type) {
      case 'grant':
        return 'bg-mint-50 text-mint-700 border-mint-100';
      case 'reserve':
        return 'bg-amber-50 text-amber-700 border-amber-100';
      case 'finalize':
        return 'bg-cobalt-50 text-cobalt-700 border-cobalt-100';
      case 'refund':
        return 'bg-signal-50 text-signal-600 border-signal-100';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line-subtle pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-cobalt-600 font-semibold">
            IMMUTABLE FINANCIAL STATEMENT // DB TRIGGER ENFORCED
          </div>
          <h1 className="text-xl font-semibold text-ink-950 mt-0.5">
            Credit Balance & Append-Only Ledger
          </h1>
        </div>
        <button
          type="button"
          onClick={loadLedger}
          className="px-3 py-1.5 rounded-sm bg-surface border border-line-subtle hover:border-ink-950 text-xs font-mono text-ink-800"
        >
          {loading ? 'Refreshing...' : 'Refresh Statement'}
        </button>
      </div>

      {/* Balance Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-surface border border-line-subtle rounded-sm p-5">
          <div className="text-[11px] font-mono uppercase text-ink-600">
            Spendable Available Balance
          </div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-ink-950 mt-1">
            {available} CR
          </div>
          <div className="text-xs text-ink-600 mt-1">
            Covers {Math.floor(available / costPerGeneration)} full video cuts
          </div>
        </div>

        <div className="bg-surface border border-line-subtle rounded-sm p-5">
          <div className="text-[11px] font-mono uppercase text-ink-600">
            Reserved In-Flight Hold
          </div>
          <div
            className={`text-2xl font-mono font-semibold tabular-nums mt-1 ${
              reserved > 0 ? 'text-amber-700' : 'text-ink-950'
            }`}
          >
            {reserved} CR
          </div>
          <div className="text-xs text-ink-600 mt-1">
            Settled on completion or refunded on failure
          </div>
        </div>

        <div className="bg-surface border border-line-subtle rounded-sm p-5">
          <div className="text-[11px] font-mono uppercase text-ink-600">
            Ledger Integrity Rule
          </div>
          <div className="text-sm font-mono font-semibold text-mint-700 mt-2">
            UNIQUE (job_id, entry_type)
          </div>
          <div className="text-xs text-ink-600 mt-1">
            Prevents double-reservation and double-refunds;{' '}
            <code className="font-mono">UPDATE/DELETE</code> rejected by trigger.
          </div>
        </div>
      </div>

      {/* Append-Only Statement Table */}
      <div className="bg-surface border border-line-subtle rounded-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line-subtle flex items-center justify-between">
          <span className="text-xs font-semibold text-ink-950">
            Ledger Entries ({ledger.length})
          </span>
          <span className="text-[11px] font-mono text-ink-400">
            Last Synced: {updatedAt ? new Date(updatedAt).toLocaleTimeString() : '—'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-canvas border-b border-line-subtle font-mono text-[11px] text-ink-600 uppercase">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Entry Type</th>
                <th className="py-2.5 px-4 text-right">Delta</th>
                <th className="py-2.5 px-4 text-right">Avail After</th>
                <th className="py-2.5 px-4 text-right">Reserved After</th>
                <th className="py-2.5 px-4">Job Ref</th>
                <th className="py-2.5 px-4">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {ledger.map((row) => (
                <tr key={row.id} className="hover:bg-canvas/60">
                  <td className="py-2.5 px-4 font-mono text-[11px] text-ink-600 whitespace-nowrap">
                    {new Date(row.created_at).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4">
                    <span
                      className={`font-mono text-[10px] uppercase font-semibold px-2 py-0.5 rounded-sm border ${badgeStyle(
                        row.entry_type
                      )}`}
                    >
                      {row.entry_type}
                    </span>
                  </td>
                  <td
                    className={`py-2.5 px-4 font-mono font-semibold text-right tabular-nums ${
                      row.delta > 0
                        ? 'text-mint-700'
                        : row.delta < 0
                        ? 'text-amber-700'
                        : 'text-ink-600'
                    }`}
                  >
                    {row.delta > 0 ? `+${row.delta}` : row.delta} CR
                  </td>
                  <td className="py-2.5 px-4 font-mono text-right tabular-nums text-ink-950">
                    {row.balance_after} CR
                  </td>
                  <td className="py-2.5 px-4 font-mono text-right tabular-nums text-ink-600">
                    {row.reserved_after} CR
                  </td>
                  <td className="py-2.5 px-4 font-mono">
                    {row.job_id ? (
                      <button
                        type="button"
                        onClick={() => onSelectJob(row.job_id!)}
                        className="text-cobalt-600 hover:underline"
                      >
                        {row.job_id.slice(0, 8)}
                      </button>
                    ) : (
                      <span className="text-ink-400">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-ink-800">{row.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
