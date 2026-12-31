import React, { useEffect, useState } from 'react';

const WALKTHROUGH_KEY = 'edxso_walkthrough_done_v1';

const STEPS = [
  {
    title: 'Welcome to EDXSO Studio',
    body: 'Make a short classroom video for a product. Each video uses 10 credits. If a video fails, those credits come back.',
  },
  {
    title: 'Describe what you want',
    body: 'On Home, type a short idea, or open Create video to add a product name and photo.',
  },
  {
    title: 'Generate the video',
    body: 'Tap Generate. We hold 10 credits while it is being made. You can leave and come back later.',
  },
  {
    title: 'Watch and download',
    body: 'Open My videos, wait until it says Ready, then tap Download. Check Credits anytime.',
  },
];

export function hasCompletedWalkthrough(): boolean {
  try {
    return window.localStorage.getItem(WALKTHROUGH_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markWalkthroughDone(): void {
  try {
    window.localStorage.setItem(WALKTHROUGH_KEY, 'true');
  } catch {
    // Ignore storage failures in private browsing.
  }
}

interface WalkthroughProps {
  open: boolean;
  onClose: () => void;
}

export const Walkthrough: React.FC<WalkthroughProps> = ({ open, onClose }) => {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  if (!open) return null;

  const current = STEPS[step];
  const isLast = step === STEPS.length - 1;

  const finish = () => {
    markWalkthroughDone();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-[24px] bg-panel border border-line-subtle shadow-pin p-6 space-y-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-ink-400">
            Step {step + 1} of {STEPS.length}
          </span>
          <button
            type="button"
            onClick={finish}
            className="text-sm font-semibold text-ink-400 hover:text-white"
          >
            Skip
          </button>
        </div>

        <div className="flex gap-1.5">
          {STEPS.map((_, index) => (
            <span
              key={index}
              className={`h-1.5 flex-1 rounded-full ${
                index <= step ? 'bg-pin-500' : 'bg-line-subtle'
              }`}
            />
          ))}
        </div>

        <div className="space-y-2">
          <h2 className="text-2xl font-semibold tracking-tight">{current.title}</h2>
          <p className="text-sm leading-relaxed text-ink-600">{current.body}</p>
        </div>

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((value) => Math.max(0, value - 1))}
            className="px-4 py-2 rounded-full text-sm font-semibold text-ink-600 disabled:opacity-30"
          >
            Back
          </button>
          <button
            type="button"
            onClick={() => {
              if (isLast) finish();
              else setStep((value) => value + 1);
            }}
            className="px-5 py-2.5 rounded-full bg-white text-black text-sm font-semibold"
          >
            {isLast ? 'Start creating' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
};
