import React, { useEffect, useState } from 'react';
import { CatalogItem, VideoJob, studioApi } from '../lib/api';

interface StudioPageProps {
  availableCredits: number | null;
  reservedCredits: number | null;
  costPerGeneration: number;
  displayName: string;
  onOpenJob: (jobId: string) => void;
  onCreate: (brief?: string) => void;
  onOpenTemplates: () => void;
}

const THUMBS = ['thumb-warm', 'thumb-cool', 'thumb-gold', 'thumb-rose'];

function statusLabel(status: VideoJob['status']): string {
  switch (status) {
    case 'queued':
      return 'Waiting';
    case 'processing':
      return 'Making';
    case 'completed':
      return 'Ready';
    case 'failed':
    case 'enqueue_failed':
      return 'Failed';
    default:
      return 'Done';
  }
}

export const StudioPage: React.FC<StudioPageProps> = ({
  availableCredits,
  reservedCredits,
  costPerGeneration,
  displayName,
  onOpenJob,
  onCreate,
  onOpenTemplates,
}) => {
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [templates, setTemplates] = useState<CatalogItem[]>([]);
  const [prompt, setPrompt] = useState(
    'A teacher shows fraction tiles on a sunny classroom desk.'
  );

  useEffect(() => {
    Promise.all([
      studioApi.listJobs(false),
      studioApi.getCatalog({ page: 1, pageSize: 8 }),
    ])
      .then(([jobsRes, catalogRes]) => {
        setJobs(jobsRes.data.jobs);
        setTemplates(catalogRes.data.items);
      })
      .catch(() => {
        // Parent handles expired sessions.
      });
  }, []);

  const activeJobs = jobs.filter(
    (job) => job.status === 'queued' || job.status === 'processing'
  );
  const recentJobs = jobs.slice(0, 4);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_280px] gap-5">
      <div className="space-y-5">
        <section className="hero-cinematic rounded-[24px] overflow-hidden border border-line-subtle min-h-[280px] p-6 sm:p-8 flex flex-col justify-end">
          <div className="inline-flex items-center gap-2 text-xs text-white/80 mb-3">
            <span className="w-2 h-2 rounded-full bg-mint-600" />
            Good evening, {displayName.split(' ')[0] || 'there'}
          </div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight max-w-xl break-words">
            What will you create today?
          </h1>
          <form
            className="mt-5 rounded-2xl bg-black/35 border border-white/10 p-3 flex flex-col sm:flex-row gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onCreate(prompt.trim());
            }}
          >
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="flex-1 min-w-0 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-white/40"
              placeholder="Describe a scene, a mood, a classroom moment..."
            />
            <button
              type="submit"
              className="shrink-0 px-4 py-2 rounded-xl bg-white text-black text-sm font-semibold"
            >
              Generate
            </button>
          </form>
        </section>

        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              title: 'Text to video',
              body: 'Describe a scene',
              action: () => onCreate(),
            },
            {
              title: 'Photo to video',
              body: 'Add a product photo',
              action: () => onCreate(),
            },
            {
              title: 'Templates',
              body: 'Start from an idea',
              action: onOpenTemplates,
            },
            {
              title: 'Classroom ad',
              body: '15 sec school video',
              action: () =>
                onCreate(
                  'A calm 15-second classroom ad showing the product in use.'
                ),
            },
          ].map((card) => (
            <button
              key={card.title}
              type="button"
              onClick={card.action}
              className="text-left rounded-2xl bg-panel border border-line-subtle p-4 hover:border-line-strong"
            >
              <div className="text-sm font-semibold">{card.title}</div>
              <div className="text-xs text-ink-400 mt-1">{card.body}</div>
            </button>
          ))}
        </section>

        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">Recent projects</h2>
            <span className="text-xs text-ink-400">{jobs.length} videos</span>
          </div>
          {recentJobs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong p-8 text-center text-sm text-ink-400">
              No videos yet. Generate your first one.
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {recentJobs.map((job, index) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => onOpenJob(job.id)}
                  className="text-left rounded-2xl overflow-hidden bg-panel border border-line-subtle"
                >
                  <div className={`h-36 ${THUMBS[index % THUMBS.length]} p-3 flex items-start justify-between`}>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-black/40">
                      {statusLabel(job.status)}
                    </span>
                    <span className="text-[10px] text-white/80">0:15</span>
                  </div>
                  <div className="p-3">
                    <div className="text-sm font-semibold truncate">
                      Classroom video
                    </div>
                    <div className="text-[11px] text-ink-400 mt-1 line-clamp-2">
                      {job.adBrief}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">Trending templates</h2>
            <button
              type="button"
              onClick={onOpenTemplates}
              className="text-xs text-ink-400 hover:text-white"
            >
              See all
            </button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {templates.slice(0, 4).map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onCreate(item.summary)}
                className="text-left rounded-2xl overflow-hidden bg-panel border border-line-subtle"
              >
                <div className={`h-20 ${THUMBS[index % THUMBS.length]}`} />
                <div className="p-3">
                  <div className="text-sm font-semibold truncate">{item.title}</div>
                  <div className="text-[11px] text-ink-400 mt-1">
                    {item.duration_sec} sec
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      <aside className="space-y-4">
        <div className="rounded-2xl bg-panel border border-line-subtle p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">Render queue</h2>
            <span className="text-[11px] text-ink-400">{activeJobs.length} active</span>
          </div>
          {activeJobs.length === 0 ? (
            <p className="text-xs text-ink-400">Nothing is being made right now.</p>
          ) : (
            <div className="space-y-3">
              {activeJobs.slice(0, 3).map((job) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => onOpenJob(job.id)}
                  className="w-full text-left"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">Classroom video</span>
                    <span className="text-ink-400">{statusLabel(job.status)}</span>
                  </div>
                  <div className="mt-2 h-1.5 rounded-full bg-wash overflow-hidden">
                    <div
                      className="h-full bg-pin-500"
                      style={{
                        width: job.status === 'processing' ? '62%' : '18%',
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-panel border border-line-subtle p-4">
          <h2 className="text-sm font-semibold">Credits</h2>
          <div className="text-3xl font-semibold tabular-nums mt-2">
            {availableCredits ?? '—'}
          </div>
          <p className="text-xs text-ink-400 mt-1">
            Each video uses {costPerGeneration} credits
            {(reservedCredits ?? 0) > 0 ? ` · ${reservedCredits} on hold` : ''}
          </p>
        </div>

        <div className="rounded-2xl bg-panel border border-line-subtle p-4">
          <h2 className="text-sm font-semibold mb-3">Recent activity</h2>
          <div className="space-y-2">
            {jobs.slice(0, 4).map((job) => (
              <button
                key={job.id}
                type="button"
                onClick={() => onOpenJob(job.id)}
                className="w-full text-left text-xs text-ink-600"
              >
                {statusLabel(job.status)} · {new Date(job.createdAt).toLocaleTimeString()}
              </button>
            ))}
            {jobs.length === 0 && (
              <p className="text-xs text-ink-400">No activity yet.</p>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
