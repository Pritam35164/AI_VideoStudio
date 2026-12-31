import React from 'react';

interface HelpPageProps {
  onStartTour: () => void;
  onGoCreate: () => void;
}

const STEPS = [
  { title: 'Sign in', body: 'Use a demo account, or create one with an email ending in @example.test.' },
  { title: 'Describe the video', body: 'On Home, type a short idea, or open Create video for more details.' },
  { title: 'Generate', body: 'Tap Generate. We hold 10 credits while the video is made.' },
  { title: 'Download when ready', body: 'Open My videos, wait until it says Ready, then tap Download.' },
];

export const HelpPage: React.FC<HelpPageProps> = ({ onStartTour, onGoCreate }) => {
  return (
    <div className="max-w-3xl mx-auto space-y-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">How to use the studio</h1>
        <p className="mt-2 text-sm text-ink-600">Four simple steps. You can replay the tour anytime.</p>
      </div>
      <ol className="space-y-3">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex gap-4 rounded-[20px] bg-panel border border-line-subtle p-4">
            <span className="w-8 h-8 rounded-full bg-white text-black text-sm font-bold flex items-center justify-center shrink-0">
              {index + 1}
            </span>
            <div>
              <h2 className="font-semibold">{step.title}</h2>
              <p className="text-sm text-ink-600 mt-1">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onStartTour}
          className="px-5 py-2.5 rounded-full bg-wash text-sm font-semibold"
        >
          Replay tour
        </button>
        <button
          type="button"
          onClick={onGoCreate}
          className="px-5 py-2.5 rounded-full bg-white text-black text-sm font-semibold"
        >
          Create a video
        </button>
      </div>
    </div>
  );
};
