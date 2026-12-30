import React, { useEffect, useState } from 'react';
import {
  ApiClientError,
  ProductItem,
  VideoJob,
  studioApi,
} from '../lib/api';

interface StudioPageProps {
  availableCredits: number | null;
  reservedCredits: number | null;
  costPerGeneration: number;
  onCreditsUpdated: () => void;
  onOpenJob: (jobId: string) => void;
}

const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_THUMBNAIL_BYTES = 10 * 1024 * 1024;

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const StudioPage: React.FC<StudioPageProps> = ({
  availableCredits,
  reservedCredits,
  costPerGeneration,
  onCreditsUpdated,
  onOpenJob,
}) => {
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [recentJobs, setRecentJobs] = useState<VideoJob[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string>('new');
  const [productName, setProductName] = useState(
    'Lumen STEM Fraction Manipulatives'
  );
  const [productDescription, setProductDescription] = useState(
    'Tactile birchwood fraction tiles for Grade 4 classroom instruction.'
  );
  const [adBrief, setAdBrief] = useState(
    'Open on a sunlit classroom desk as a teacher introduces 1/2 and 1/4 fraction blocks, followed by students comparing equivalent fractions and a clean curriculum summary card.'
  );
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [targetDurationSec, setTargetDurationSec] = useState<number>(15);

  // Validated file metadata only (zero binary secret leakage)
  const [thumbnailName, setThumbnailName] = useState<string>('fraction-kit-box.png');
  const [thumbnailBytes, setThumbnailBytes] = useState<number>(184320);
  const [thumbnailMime, setThumbnailMime] = useState<
    'image/jpeg' | 'image/png' | 'image/webp'
  >('image/png');
  const [fileError, setFileError] = useState<string | null>(null);

  // Idempotency-Key control
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    generateUuid()
  );
  const [pinIdempotencyKey, setPinIdempotencyKey] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{
    kind: 'accepted' | 'replay' | 'error';
    title: string;
    detail: string;
    requestId?: string | null;
    jobId?: string;
  } | null>(null);

  const loadWorkspaceData = async () => {
    try {
      const [prodRes, jobsRes] = await Promise.all([
        studioApi.listProducts(),
        studioApi.listJobs(false),
      ]);
      setProducts(prodRes.data.products);
      setRecentJobs(jobsRes.data.jobs.slice(0, 6));
    } catch {
      // Handled by parent auth state if 401
    }
  };

  useEffect(() => {
    loadWorkspaceData();
  }, []);

  const handleFileInspect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_MIMES.includes(file.type as typeof ALLOWED_MIMES[number])) {
      setFileError(
        `Rejected MIME type "${file.type || 'unknown'}". Allowed: image/jpeg, image/png, image/webp.`
      );
      return;
    }

    if (file.size > MAX_THUMBNAIL_BYTES) {
      setFileError('Thumbnail exceeds 10 MB metadata validation limit.');
      return;
    }

    const sanitizedName = file.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120);
    setThumbnailName(sanitizedName);
    setThumbnailBytes(file.size);
    setThumbnailMime(file.type as 'image/jpeg' | 'image/png' | 'image/webp');
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fileError) return;
    setSubmitting(true);
    setFeedback(null);

    const activeKey = idempotencyKey;

    try {
      const payload =
        selectedProductId !== 'new'
          ? {
              productId: selectedProductId,
              adBrief,
              aspectRatio,
              targetDurationSec,
            }
          : {
              productName: productName.trim(),
              productDescription: productDescription.trim(),
              thumbnailName,
              thumbnailBytes,
              thumbnailMime,
              adBrief: adBrief.trim(),
              aspectRatio,
              targetDurationSec,
            };

      const { data, status } = await studioApi.generateVideo(activeKey, payload);
      onCreditsUpdated();
      await loadWorkspaceData();

      if (!pinIdempotencyKey) {
        setIdempotencyKey(generateUuid());
      }

      if (data.idempotentReplay || status === 200) {
        setFeedback({
          kind: 'replay',
          title: 'HTTP 200 — Idempotent Replay Detected (Zero Extra Credits Charged)',
          detail: `Key "${activeKey}" already mapped to job ${data.jobId}. Existing job returned without a second credit reservation.`,
          requestId: data.requestId,
          jobId: data.jobId,
        });
      } else {
        setFeedback({
          kind: 'accepted',
          title: `HTTP 202 Accepted — ${data.reservedCredits} Credits Reserved Atomically`,
          detail: `Job ${data.jobId} enqueued to BullMQ worker tier. Transitioning to live telemetry...`,
          requestId: data.requestId,
          jobId: data.jobId,
        });
        setTimeout(() => {
          onOpenJob(data.jobId);
        }, 700);
      }
    } catch (err) {
      onCreditsUpdated();
      await loadWorkspaceData();
      if (err instanceof ApiClientError) {
        setFeedback({
          kind: 'error',
          title: `HTTP ${err.status} — ${err.code}`,
          detail: err.message,
          requestId: err.requestId,
        });
      } else {
        setFeedback({
          kind: 'error',
          title: 'Generation Request Failed',
          detail: 'Unable to reach /api/generate.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line-subtle pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-cobalt-600 font-semibold">
            ASYNC PRODUCTION PIPELINE // BULLMQ + ATOMIC CREDIT LEDGER
          </div>
          <h1 className="text-xl font-semibold text-ink-950 mt-0.5">
            Curriculum Video Ad Workbench
          </h1>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono">
          <span className="px-2 py-1 rounded-sm bg-surface border border-line-subtle text-ink-800">
            RENDER WINDOW: 30–90s
          </span>
          <span className="px-2 py-1 rounded-sm bg-cobalt-50 border border-cobalt-100 text-cobalt-700 font-semibold">
            COST: {costPerGeneration} CR / CUT
          </span>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-4 rounded-sm border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            feedback.kind === 'accepted'
              ? 'bg-mint-50 border-mint-100 text-ink-950'
              : feedback.kind === 'replay'
              ? 'bg-amber-50 border-amber-100 text-ink-950'
              : 'bg-signal-50 border-signal-100 text-ink-950'
          }`}
        >
          <div className="space-y-1">
            <div
              className={`font-mono font-semibold ${
                feedback.kind === 'accepted'
                  ? 'text-mint-700'
                  : feedback.kind === 'replay'
                  ? 'text-amber-700'
                  : 'text-signal-600'
              }`}
            >
              {feedback.title}
            </div>
            <div className="text-ink-800">{feedback.detail}</div>
            {feedback.requestId && (
              <div className="font-mono text-[11px] text-ink-600">
                request_id: {feedback.requestId}
              </div>
            )}
          </div>
          {feedback.jobId && (
            <button
              type="button"
              onClick={() => onOpenJob(feedback.jobId!)}
              className="shrink-0 px-3 py-1.5 rounded-sm bg-ink-950 text-surface font-mono text-xs hover:bg-cobalt-600 transition-colors"
            >
              Inspect Job Telemetry &rarr;
            </button>
          )}
        </div>
      )}

      {/* Two-Column Production Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols: Product & Brief Specification Form */}
        <form
          onSubmit={handleGenerate}
          className="lg:col-span-7 bg-surface border border-line-subtle rounded-sm p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-line-subtle pb-3">
            <h2 className="text-sm font-semibold text-ink-950">
              1. Product Metadata & Pedagogical Ad Brief
            </h2>
            <span className="text-[11px] font-mono text-ink-400">
              ZOD STRICT SCHEMA
            </span>
          </div>

          {/* Product Selector */}
          <div>
            <label className="block text-xs font-medium text-ink-800 mb-1">
              Product Source
            </label>
            <select
              value={selectedProductId}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedProductId(val);
                const found = products.find((p) => p.id === val);
                if (found && found.ad_brief) {
                  setAdBrief(found.ad_brief);
                }
              }}
              className="w-full px-3 py-2 text-xs font-medium bg-canvas border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
            >
              <option value="new">+ Register New Curriculum Product</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  Existing: {p.name} ({p.id.slice(0, 8)})
                </option>
              ))}
            </select>
          </div>

          {selectedProductId === 'new' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3.5 bg-canvas border border-line-subtle rounded-sm">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink-800 mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm bg-surface border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink-800 mb-1">
                  Classroom Context / Description
                </label>
                <input
                  type="text"
                  maxLength={2000}
                  value={productDescription}
                  onChange={(e) => setProductDescription(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-surface border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-ink-800 mb-1">
                  Product Thumbnail Metadata Inspector (JPEG / PNG / WebP, max 10 MB)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="cursor-pointer px-3 py-1.5 rounded-sm bg-surface border border-line-strong hover:border-cobalt-600 text-xs font-medium text-ink-800 transition-colors">
                    Select Local Image to Inspect
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleFileInspect}
                      className="hidden"
                    />
                  </label>
                  <div className="font-mono text-[11px] text-ink-600">
                    {thumbnailName} ({Math.round(thumbnailBytes / 1024)} KB,{' '}
                    {thumbnailMime})
                  </div>
                </div>
                {fileError && (
                  <p className="mt-1.5 text-xs text-signal-600 font-medium">
                    {fileError}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Aspect Ratio & Duration */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-ink-800 mb-1">
                Frame Aspect Ratio
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['16:9', '9:16', '1:1'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`py-1.5 text-xs font-mono rounded-sm border transition-colors ${
                      aspectRatio === ratio
                        ? 'bg-ink-950 text-surface border-ink-950 font-semibold'
                        : 'bg-canvas text-ink-600 border-line-subtle hover:text-ink-950'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-800 mb-1">
                Target Cut Length
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {[15, 30].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setTargetDurationSec(sec)}
                    className={`py-1.5 text-xs font-mono rounded-sm border transition-colors ${
                      targetDurationSec === sec
                        ? 'bg-ink-950 text-surface border-ink-950 font-semibold'
                        : 'bg-canvas text-ink-600 border-line-subtle hover:text-ink-950'
                    }`}
                  >
                    {sec}s Spot
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Ad Brief */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-ink-800">
                Creative & Pedagogical Brief (10–2000 chars)
              </label>
              <span className="font-mono text-[11px] text-ink-400">
                {adBrief.length} / 2000
              </span>
            </div>
            <textarea
              rows={4}
              required
              minLength={10}
              maxLength={2000}
              value={adBrief}
              onChange={(e) => setAdBrief(e.target.value)}
              className="w-full p-3 text-xs leading-relaxed bg-canvas border border-line-subtle rounded-sm focus:outline-none focus:border-cobalt-600"
              placeholder="Describe the classroom learning moment and visual focus..."
            />
          </div>

          {/* Idempotency-Key Control Bar */}
          <div className="p-3.5 rounded-sm bg-canvas border border-line-subtle space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-950 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-cobalt-600" />
                Request Idempotency-Key Header
              </span>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-[11px] text-ink-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pinIdempotencyKey}
                    onChange={(e) => setPinIdempotencyKey(e.target.checked)}
                    className="rounded-sm"
                  />
                  Pin key to test duplicate replay
                </label>
                <button
                  type="button"
                  onClick={() => setIdempotencyKey(generateUuid())}
                  className="px-2 py-0.5 text-[11px] font-mono bg-surface border border-line-subtle rounded-sm hover:border-ink-950"
                >
                  Rotate UUID
                </button>
              </div>
            </div>
            <input
              type="text"
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              className="w-full px-2.5 py-1 text-xs font-mono bg-surface border border-line-subtle rounded-sm text-ink-800"
            />
          </div>

          <div className="pt-1 flex items-center justify-between gap-4">
            <div className="text-[11px] text-ink-600">
              Immediate <code className="font-mono text-ink-950">202 Accepted</code>{' '}
              response; worker executes asynchronously.
            </div>
            <button
              type="submit"
              disabled={submitting || Boolean(fileError)}
              className="px-5 py-2.5 rounded-sm bg-cobalt-600 hover:bg-cobalt-700 disabled:opacity-50 text-surface text-xs font-semibold tracking-wide transition-colors shrink-0"
            >
              {submitting
                ? 'Reserving & Enqueueing...'
                : `Reserve ${costPerGeneration} CR & Generate Video`}
            </button>
          </div>
        </form>

        {/* Right 5 Cols: Pre-Flight Ledger Contract + Recent Jobs */}
        <div className="lg:col-span-5 space-y-5">
          {/* Credit State-Machine Pre-Flight Card */}
          <div className="bg-surface border border-line-subtle rounded-sm p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-line-subtle pb-3">
              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-ink-400">
                  TRANSACTIONAL GUARANTEE
                </div>
                <h2 className="text-sm font-semibold text-ink-950">
                  2. Credit Reservation Pre-Flight
                </h2>
              </div>
              <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-sm bg-mint-50 text-mint-700 border border-mint-100">
                SELECT ... FOR UPDATE
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2.5 bg-canvas border border-line-subtle rounded-sm">
                <div className="text-[10px] font-mono uppercase text-ink-600">
                  Available Now
                </div>
                <div className="text-base font-mono font-semibold tabular-nums text-ink-950 mt-0.5">
                  {availableCredits ?? '—'} CR
                </div>
              </div>
              <div className="p-2.5 bg-amber-50 border border-amber-100 rounded-sm">
                <div className="text-[10px] font-mono uppercase text-amber-700">
                  Reserve Hold ({reservedCredits ?? 0} CR Active)
                </div>
                <div className="text-base font-mono font-semibold tabular-nums text-amber-700 mt-0.5">
                  -{costPerGeneration} CR
                </div>
              </div>
              <div className="p-2.5 bg-canvas border border-line-subtle rounded-sm">
                <div className="text-[10px] font-mono uppercase text-ink-600">
                  After Enqueue
                </div>
                <div className="text-base font-mono font-semibold tabular-nums text-ink-950 mt-0.5">
                  {availableCredits !== null
                    ? Math.max(availableCredits - costPerGeneration, 0)
                    : '—'}{' '}
                  CR
                </div>
              </div>
            </div>

            <div className="text-xs text-ink-600 space-y-1.5 leading-relaxed">
              <div className="flex items-start gap-2">
                <span className="font-mono text-cobalt-600 font-semibold">01</span>
                <span>
                  <strong>Idempotent Reserve:</strong> Duplicate{' '}
                  <code className="font-mono">(user_id, idempotency_key)</code>{' '}
                  replays return the existing job with zero balance change.
                </span>
              </div>
              <div className="flex items-start gap-2">
                <span className="font-mono text-signal-600 font-semibold">02</span>
                <span>
                  <strong>Automatic Compensation:</strong> If Redis/BullMQ enqueue
                  or all worker retries fail, reserved credits return to{' '}
                  <code className="font-mono">available_balance</code> via a unique{' '}
                  <code className="font-mono">refund</code> ledger entry.
                </span>
              </div>
            </div>
          </div>

          {/* Recent Studio Jobs List */}
          <div className="bg-surface border border-line-subtle rounded-sm p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-line-subtle pb-3">
              <h2 className="text-sm font-semibold text-ink-950">
                Recent Studio Jobs ({recentJobs.length})
              </h2>
              <button
                type="button"
                onClick={loadWorkspaceData}
                className="text-xs font-mono text-cobalt-600 hover:underline"
              >
                Refresh
              </button>
            </div>

            {recentJobs.length === 0 ? (
              <div className="py-6 text-center text-xs text-ink-600">
                No video generation jobs submitted yet.
              </div>
            ) : (
              <div className="divide-y divide-line-subtle">
                {recentJobs.map((job) => (
                  <div
                    key={job.id}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-ink-950">
                          {job.id.slice(0, 8)}
                        </span>
                        <span
                          className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded-sm border ${
                            job.status === 'completed'
                              ? 'bg-mint-50 text-mint-700 border-mint-100'
                              : job.status === 'processing' ||
                                job.status === 'queued'
                              ? 'bg-amber-50 text-amber-700 border-amber-100'
                              : 'bg-signal-50 text-signal-600 border-signal-100'
                          }`}
                        >
                          {job.status}
                        </span>
                      </div>
                      <p className="text-xs text-ink-600 truncate mt-0.5">
                        {job.adBrief}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenJob(job.id)}
                      className="shrink-0 px-2.5 py-1 rounded-sm border border-line-subtle hover:border-ink-950 text-xs font-mono text-ink-800"
                    >
                      Open &rarr;
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
