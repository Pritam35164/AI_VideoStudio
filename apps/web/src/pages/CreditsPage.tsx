import React, { useEffect, useState } from 'react';
import { CreditLedgerEntry, studioApi } from '../lib/api';

interface CreditsPageProps {
  onSelectJob: (jobId: string) => void;
}

function entryLabel(type: CreditLedgerEntry['entry_type']): string {
  switch (type) {
    case 'grant':
      return 'Added';
    case 'reserve':
      return 'On hold';
    case 'finalize':
      return 'Used';
    case 'refund':
      return 'Returned';
  }
}

export const CreditsPage: React.FC<CreditsPageProps> = ({ onSelectJob }) => {
  const [available, setAvailable] = useState(0);
  const [reserved, setReserved] = useState(0);
  const [costPerGeneration, setCostPerGeneration] = useState(10);
  const [ledger, setLedger] = useState<CreditLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const loadLedger = async () => {
    setLoading(true);
    try {
      const { data } = await studioApi.getCreditsBalance();
      setAvailable(data.available);
      setReserved(data.reserved);
      setCostPerGeneration(data.costPerGeneration);
      setLedger(data.ledger);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLedger();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Credits</h1>
          <p className="mt-1 text-sm text-ink-600">
            Each video uses {costPerGeneration} credits. If a video fails, the credits come back.
          </p>
        </div>
        <button
          type="button"
          onClick={loadLedger}
          className="px-4 py-2 rounded-full bg-wash text-sm font-semibold"
        >
          {loading ? 'Updating...' : 'Refresh'}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-[24px] bg-panel border border-line-subtle p-5">
          <div className="text-sm text-ink-400">Ready to use</div>
          <div className="text-4xl font-semibold tabular-nums mt-1">{available}</div>
        </div>
        <div className="rounded-[24px] bg-panel border border-line-subtle p-5">
          <div className="text-sm text-amber-600">On hold</div>
          <div className="text-4xl font-semibold tabular-nums mt-1 text-amber-600">{reserved}</div>
        </div>
      </div>

      <div className="rounded-[24px] bg-panel border border-line-subtle overflow-hidden">
        <div className="px-5 py-4 border-b border-line-subtle font-semibold">History</div>
        {ledger.map((row) => (
          <div
            key={row.id}
            className="px-5 py-4 flex items-center justify-between gap-4 border-b border-line-subtle last:border-0"
          >
            <div>
              <div className="text-sm font-semibold">{entryLabel(row.entry_type)}</div>
              <div className="text-xs text-ink-400 mt-0.5">
                {new Date(row.created_at).toLocaleString()}
              </div>
            </div>
            <div className="text-right">
              <div className="text-sm font-semibold tabular-nums">
                {row.delta > 0 ? `+${row.delta}` : row.delta}
              </div>
              {row.job_id && (
                <button
                  type="button"
                  onClick={() => onSelectJob(row.job_id!)}
                  className="text-xs font-semibold text-pin-500"
                >
                  View video
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
