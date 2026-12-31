import React, { useEffect, useRef, useState } from 'react';
import { ApiClientError, VideoJob, studioApi } from '../lib/api';

interface JobDetailPageProps {
  jobId: string;
  onSelectJob: (jobId: string) => void;
  onBackToStudio: () => void;
  onCreditsUpdated: () => void;
}

function statusLabel(status: VideoJob['status']): string {
  switch (status) {
    case 'queued':
      return 'Waiting to start';
    case 'processing':
      return 'Making your video';
    case 'completed':
      return 'Ready';
    case 'failed':
    case 'enqueue_failed':
      return 'Could not finish';
    default:
      return 'Credits returned';
  }
}

export const JobDetailPage: React.FC<JobDetailPageProps> = ({
  jobId,
  onSelectJob,
  onBackToStudio,
  onCreditsUpdated,
}) => {
  const [job, setJob] = useState<VideoJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorInfo, setErrorInfo] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [downloadReady, setDownloadReady] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const pollCountRef = useRef(0);

  useEffect(() => {
    setDownloadReady(false);
    setDownloadError(null);
    pollCountRef.current = 0;
    let cancelled = false;
    let timerId: number | undefined;

    const fetchStatus = async () => {
      try {
        const { data } = await studioApi.getJob(jobId);
        if (cancelled) return;
        setJob(data.job);
        setErrorInfo(null);
        setLoading(false);
        if (data.job.status === 'queued' || data.job.status === 'processing') {
          pollCountRef.current += 1;
          timerId = window.setTimeout(
            fetchStatus,
            Math.min(3000 + pollCountRef.current * 500, 8000)
          );
        } else {
          onCreditsUpdated();
        }
      } catch (err) {
        if (cancelled) return;
        setLoading(false);
        setJob(null);
        setErrorInfo(
          err instanceof ApiClientError
            ? err.status === 403
              ? 'You can only open videos from your own account.'
              : err.message
            : 'Could not load this video. Please try again.'
        );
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
      if (err instanceof ApiClientError) setErrorInfo(err.message);
    } finally {
      setRetrying(false);
    }
  };

  const handleDownload = async () => {
    if (!job?.signedDownloadUrl) return;
    setDownloadError(null);
    try {
      await studioApi.fetchSignedArtifact(job.signedDownloadUrl);
      setDownloadReady(true);
    } catch {
      setDownloadError('This download link expired. Refresh the page and try again.');
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <button
        type="button"
        onClick={onBackToStudio}
        className="text-sm font-semibold text-ink-400 hover:text-white"
      >
        ← Back home
      </button>
      <h1 className="text-3xl font-semibold tracking-tight">Your video</h1>

      {errorInfo && (
        <div className="p-4 rounded-2xl bg-pin-50 text-sm text-pin-500">{errorInfo}</div>
      )}
      {loading && !job && !errorInfo && (
        <div className="p-8 rounded-[24px] bg-panel text-center text-sm text-ink-400">
          Checking progress...
        </div>
      )}

      {job && (
        <div className="rounded-[24px] bg-panel border border-line-subtle p-5 sm:p-6 space-y-5">
          <div className="hero-cinematic h-48 rounded-2xl" />
          <div className="flex items-center justify-between">
            <span className="text-lg font-semibold">{statusLabel(job.status)}</span>
            <span className="text-sm text-ink-400">{job.reservedCredits} credits</span>
          </div>
          <p className="text-sm text-ink-600 leading-relaxed">{job.adBrief}</p>

          {(job.status === 'queued' || job.status === 'processing') && (
            <div className="rounded-2xl bg-wash p-4 text-sm text-ink-400">
              Please wait. This page updates on its own.
            </div>
          )}

          {job.status === 'completed' && job.signedDownloadUrl && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={handleDownload}
                className="w-full py-3 rounded-full bg-white text-black text-sm font-semibold"
              >
                Download video
              </button>
              {downloadReady && (
                <p className="text-sm text-mint-600">
                  Your video is ready. The download link only works for a short time.
                </p>
              )}
              {downloadError && <p className="text-sm text-pin-500">{downloadError}</p>}
            </div>
          )}

          {job.failureReason && (
            <div className="rounded-2xl bg-pin-50 p-4 space-y-3">
              <p className="text-sm text-pin-500">
                This video could not be finished. Your credits were returned.
              </p>
              {(job.status === 'failed' || job.status === 'enqueue_failed') && (
                <button
                  type="button"
                  disabled={retrying}
                  onClick={handleRetry}
                  className="px-4 py-2 rounded-full bg-white text-black text-sm font-semibold"
                >
                  {retrying ? 'Trying again...' : 'Try again'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
