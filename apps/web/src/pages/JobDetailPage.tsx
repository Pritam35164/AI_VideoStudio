import React, { useEffect, useRef, useState } from 'react';
import { ApiClientError, VideoJob, studioApi } from '../lib/api';

interface JobDetailPageProps {
  jobId: string;
  onSelectJob: (jobId: string) => void;
  onBackToStudio: () => void;
  onCreditsUpdated: () => void;
}

export const JobDetailPage: React.FC<JobDetailPageProps> = ({
  jobId,
  onSelectJob,
  onBackToStudio,
  onCreditsUpdated,
}) => {
  const [job, setJob] = useState<VideoJob | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorInfo, setErrorInfo] = useState<{
    status: number;
    code: string;
    message: string;
    requestId: string | null;
  } | null>(null);

  const [lookupInput, setLookupInput] = useState<string>(jobId);
  const [retrying, setRetrying] = useState<boolean>(false);
  const [artifactData, setArtifactData] = useState<Record<string, unknown> | null>(
    null
  );
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const pollCountRef = useRef<number>(0);

  useEffect(() => {
    setLookupInput(jobId);
    setArtifactData(null);
    setArtifactError(null);
    pollCountRef.current = 0;

    let cancelled = false;
    let timerId: number | undefined;

    const fetchStatus = async () => {
      try {
        const { data } = await studioApi.getJob(jobId);
        if (cancelled) return;
        setJob(data.job);
        setRequestId(data.requestId);
        setErrorInfo(null);
        setLoading(false);

        const isActive =
          data.job.status === 'queued' || data.job.status === 'processing';
        if (isActive) {
          pollCountRef.current += 1;
          // 3s polling with gentle backoff up to 8s
          const nextDelayMs = Math.min(3000 + pollCountRef.current * 500, 8000);
          timerId = window.setTimeout(fetchStatus, nextDelayMs);
        } else {
          onCreditsUpdated();
        }
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        setJob(null);
        if (err instanceof ApiClientError) {
          setErrorInfo({
            status: err.status,
            code: err.code,
            message: err.message,
            requestId: err.requestId,
          });
        } else {
          setErrorInfo({
            status: 500,
            code: 'network_error',
            message: 'Unable to poll job status.',
            requestId: null,
          });
        }
      }
    };

    fetchStatus();

    return () => {
      cancelled = true;
      if (timerId) window.clearTimeout(timerId);
    };
  }, [jobId]);

  const handleRetry = async () => {
    if (!job) return;
    setRetrying(true);
    try {
      const { data } = await studioApi.retryJob(job.id);
      onCreditsUpdated();
      onSelectJob(data.jobId);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorInfo({
          status: err.status,
          code: err.code,
          message: err.message,
          requestId: err.requestId,
        });
      }
    } finally {
      setRetrying(false);
    }
  };

  const handleVerifySignedUrl = async () => {
    if (!job?.signedDownloadUrl) return;
    setArtifactError(null);
    try {
      const payload = await studioApi.fetchSignedArtifact(job.signedDownloadUrl);
      setArtifactData(payload);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setArtifactError(`HTTP ${err.status} (${err.code}): ${err.message}`);
      } else {
        setArtifactError('Failed to verify signed download URL.');
      }
    }
  };

  const isRetryable =
    job && (job.status === 'failed' || job.status === 'enqueue_failed');

  return (
    <div className="space-y-6">
      {/* Top Bar with Back Navigation & IDOR Test Lookup */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-line-subtle pb-4">
        <div>
          <button
            type="button"
            onClick={onBackToStudio}
            className="text-xs font-mono text-cobalt-600 hover:underline mb-1 inline-block"
          >
            &larr; Back to Ad Cut Workbench
          </button>
          <h1 className="text-xl font-semibold text-ink-950">
            Render Job Telemetry & Signed Delivery
          </h1>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (lookupInput.trim()) onSelectJob(lookupInput.trim());
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Paste Job UUID (test ownership / IDOR)"
            className="w-64 px-2.5 py-1.5 text-xs font-mono bg-surface border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-sm bg-ink-950 text-surface text-xs font-mono hover:bg-cobalt-600 transition-colors"
          >
            Inspect UUID
          </button>
        </form>
      </div>

      {/* Error / IDOR 403 State */}
      {errorInfo && (
        <div className="p-5 rounded-sm bg-signal-50 border border-signal-100 space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-signal-600">
              HTTP {errorInfo.status} // {errorInfo.code.toUpperCase()}
            </span>
            {errorInfo.requestId && (
              <span className="font-mono text-xs text-ink-600">
                request_id: {errorInfo.requestId}
              </span>
            )}
          </div>
          <p className="text-sm text-ink-950 font-medium">{errorInfo.message}</p>
          {errorInfo.status === 403 && (
            <p className="text-xs text-ink-600">
              Ownership check enforced: <code className="font-mono">GET /api/jobs/:id</code>{' '}
              verified that the authenticated JWT subject does not own this job and
              logged an <code className="font-mono">idor_job_access_denied</code>{' '}
              security telemetry event.
            </p>
          )}
        </div>
      )}

      {loading && !job && !errorInfo && (
        <div className="p-8 bg-surface border border-line-subtle rounded-sm text-center text-xs font-mono text-ink-600">
          Polling /api/jobs/{jobId}...
        </div>
      )}

      {job && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 Cols: State Timeline & Metadata */}
          <div className="lg:col-span-7 bg-surface border border-line-subtle rounded-sm p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-4">
              <div>
                <div className="text-[11px] font-mono text-ink-400">JOB UUID</div>
                <div className="font-mono text-sm font-semibold text-ink-950">
                  {job.id}
                </div>
              </div>
              <span
                className={`font-mono text-xs uppercase font-semibold px-2.5 py-1 rounded-sm border ${
                  job.status === 'completed'
                    ? 'bg-mint-50 text-mint-700 border-mint-100'
                    : job.status === 'queued' || job.status === 'processing'
                    ? 'bg-amber-50 text-amber-700 border-amber-100'
                    : 'bg-signal-50 text-signal-600 border-signal-100'
                }`}
              >
                STATUS: {job.status}
              </span>
            </div>

            {/* 4-Step Pipeline Progress */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              {[
                {
                  step: '01',
                  title: 'Queued & Reserved',
                  done: true,
                  active: job.status === 'queued',
                },
                {
                  step: '02',
                  title: 'Worker Rendering',
                  done:
                    job.status === 'processing' ||
                    job.status === 'completed' ||
                    job.status === 'failed',
                  active: job.status === 'processing',
                },
                {
                  step: '03',
                  title:
                    job.status === 'completed'
                      ? 'Credits Settled'
                      : job.status === 'queued' || job.status === 'processing'
                      ? 'Ledger Settlement'
                      : 'Credits Refunded',
                  done:
                    job.status !== 'queued' && job.status !== 'processing',
                  active: false,
                },
                {
                  step: '04',
                  title: 'Signed Delivery',
                  done: job.status === 'completed',
                  active: false,
                },
              ].map((s) => (
                <div
                  key={s.step}
                  className={`p-3 rounded-sm border text-xs ${
                    s.active
                      ? 'bg-signal-50 border-signal-500 text-ink-950'
                      : s.done
                      ? 'bg-cobalt-50 border-cobalt-100 text-ink-950'
                      : 'bg-canvas border-line-subtle text-ink-400'
                  }`}
                >
                  <div className="font-mono text-[10px] font-semibold">
                    STAGE {s.step}
                  </div>
                  <div className="font-medium mt-1">{s.title}</div>
                </div>
              ))}
            </div>

            {/* Telemetry Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 bg-canvas border border-line-subtle rounded-sm">
                <div className="text-[10px] font-mono text-ink-600">
                  RESERVED CREDITS
                </div>
                <div className="font-mono font-semibold text-ink-950 mt-0.5">
                  {job.reservedCredits} CR
                </div>
              </div>
              <div className="p-3 bg-canvas border border-line-subtle rounded-sm">
                <div className="text-[10px] font-mono text-ink-600">
                  WORKER ATTEMPTS
                </div>
                <div className="font-mono font-semibold text-ink-950 mt-0.5">
                  {job.attempts} / {job.maxAttempts}
                </div>
              </div>
              <div className="p-3 bg-canvas border border-line-subtle rounded-sm col-span-2 sm:col-span-1">
                <div className="text-[10px] font-mono text-ink-600">
                  LAST POLL REQ ID
                </div>
                <div className="font-mono text-[11px] truncate text-ink-950 mt-0.5">
                  {requestId || '—'}
                </div>
              </div>
            </div>

            {/* Brief */}
            <div className="space-y-1">
              <div className="text-[11px] font-mono uppercase text-ink-600">
                Submitted Pedagogical Brief
              </div>
              <div className="p-3 bg-canvas border border-line-subtle rounded-sm text-xs text-ink-800 leading-relaxed">
                {job.adBrief}
              </div>
            </div>

            {/* Sanitized Failure Reason + Idempotent Retry Action */}
            {job.failureReason && (
              <div className="p-4 rounded-sm bg-signal-50 border border-signal-100 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-signal-600">
                    TERMINAL FAILURE — CREDITS AUTOMATICALLY REFUNDED
                  </span>
                </div>
                <p className="text-xs text-ink-950 font-mono">
                  {job.failureReason}
                </p>
                {isRetryable && (
                  <button
                    type="button"
                    disabled={retrying}
                    onClick={handleRetry}
                    className="px-3.5 py-1.5 rounded-sm bg-ink-950 hover:bg-cobalt-600 text-surface text-xs font-semibold transition-colors"
                  >
                    {retrying
                      ? 'Submitting Idempotent Retry...'
                      : 'Retry Failed Job (Re-reserves Returned Credits)'}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right 5 Cols: Private Artifact Stage & Short-Lived Signed URL Inspector */}
          <div className="lg:col-span-5 bg-surface border border-line-subtle rounded-sm p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-line-subtle pb-3">
              <div>
                <div className="text-[11px] font-mono uppercase text-ink-400">
                  PRIVATE STORAGE BUCKET: generated-videos
                </div>
                <h2 className="text-sm font-semibold text-ink-950">
                  Short-Lived Signed Artifact Preview
                </h2>
              </div>
              {job.signedUrlExpiresInSeconds && (
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-sm bg-mint-50 text-mint-700 border border-mint-100">
                  TTL: {job.signedUrlExpiresInSeconds}s
                </span>
              )}
            </div>

            <div className="studio-stage-grid border border-line-subtle rounded-sm p-5 min-h-[190px] flex flex-col justify-between">
              {job.status === 'completed' && job.signedDownloadUrl ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-mint-700 bg-mint-50 border border-mint-100 px-2 py-0.5 rounded-sm">
                      RENDER COMPLETE // 1080p MP4
                    </span>
                    <span className="font-mono text-[11px] text-ink-600">
                      {job.completedAt
                        ? new Date(job.completedAt).toLocaleTimeString()
                        : ''}
                    </span>
                  </div>

                  <div className="p-2.5 bg-surface border border-line-subtle rounded-sm font-mono text-[11px] text-ink-800 break-all">
                    {job.signedDownloadUrl}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleVerifySignedUrl}
                      className="px-3 py-1.5 rounded-sm bg-cobalt-600 hover:bg-cobalt-700 text-surface text-xs font-semibold transition-colors"
                    >
                      Verify & Load Private Artifact Manifest
                    </button>
                  </div>
                </div>
              ) : job.status === 'queued' || job.status === 'processing' ? (
                <div className="my-auto text-center space-y-2">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-sm bg-surface border border-line-subtle font-mono text-xs text-signal-600">
                    <span className="w-2 h-2 rounded-full bg-signal-500 animate-ping" />
                    Worker Executing Server-Side Pipeline...
                  </div>
                  <p className="text-xs text-ink-600 max-w-xs mx-auto">
                    Polling every 3s. Short-lived signed URL will be minted only
                    after ownership verification and render completion.
                  </p>
                </div>
              ) : (
                <div className="my-auto text-center text-xs font-mono text-ink-600">
                  No artifact generated (job status: {job.status}).
                </div>
              )}
            </div>

            {artifactError && (
              <div className="p-3 bg-signal-50 border border-signal-100 rounded-sm text-xs font-mono text-signal-600">
                {artifactError}
              </div>
            )}

            {artifactData && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono uppercase text-mint-700 font-semibold">
                  Verified Private Artifact Payload (Watermarked)
                </div>
                <pre className="p-3 bg-canvas border border-line-subtle rounded-sm text-[11px] font-mono text-ink-950 overflow-x-auto">
                  {JSON.stringify(artifactData, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
