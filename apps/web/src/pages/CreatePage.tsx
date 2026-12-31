import React, { useEffect, useState } from 'react';
import {
  ApiClientError,
  ProductItem,
  studioApi,
} from '../lib/api';

interface CreatePageProps {
  costPerGeneration: number;
  onCreditsUpdated: () => void;
  onOpenJob: (jobId: string) => void;
}

const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_THUMBNAIL_BYTES = 10 * 1024 * 1024;
const PREFILL_KEY = 'edxso_prefill_brief';

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const CreatePage: React.FC<CreatePageProps> = ({
  costPerGeneration,
  onCreditsUpdated,
  onOpenJob,
}) => {
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [selectedProductId, setSelectedProductId] = useState<string>('new');
  const [productName, setProductName] = useState('Classroom fraction kit');
  const [productDescription, setProductDescription] = useState(
    'Wooden fraction tiles for Grade 4 math class.'
  );
  const [adBrief, setAdBrief] = useState(() => {
    try {
      return (
        window.sessionStorage.getItem(PREFILL_KEY) ||
        'A teacher shows half and quarter fraction tiles on a sunny classroom desk, then students match the pieces.'
      );
    } catch {
      return 'A teacher shows half and quarter fraction tiles on a sunny classroom desk, then students match the pieces.';
    }
  });
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [targetDurationSec, setTargetDurationSec] = useState<number>(15);
  const [thumbnailName, setThumbnailName] = useState<string>('');
  const [thumbnailBytes, setThumbnailBytes] = useState<number>(0);
  const [thumbnailMime, setThumbnailMime] = useState<
    'image/jpeg' | 'image/png' | 'image/webp' | ''
  >('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    studioApi
      .listProducts()
      .then((res) => setProducts(res.data.products))
      .catch(() => undefined);
    try {
      window.sessionStorage.removeItem(PREFILL_KEY);
    } catch {
      // Ignore storage issues.
    }
  }, []);

  const handleFileInspect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_MIMES.includes(file.type as (typeof ALLOWED_MIMES)[number])) {
      setFileError('Please choose a JPG, PNG, or WebP photo.');
      return;
    }
    if (file.size > MAX_THUMBNAIL_BYTES) {
      setFileError('Please choose a photo smaller than 10 MB.');
      return;
    }
    setThumbnailName(file.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120));
    setThumbnailBytes(file.size);
    setThumbnailMime(file.type as 'image/jpeg' | 'image/png' | 'image/webp');
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fileError) return;
    setSubmitting(true);
    setError(null);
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
              thumbnailName: thumbnailName || undefined,
              thumbnailBytes: thumbnailBytes || undefined,
              thumbnailMime: thumbnailMime || undefined,
              adBrief: adBrief.trim(),
              aspectRatio,
              targetDurationSec,
            };
      const { data } = await studioApi.generateVideo(generateUuid(), payload);
      onCreditsUpdated();
      onOpenJob(data.jobId);
    } catch (err) {
      onCreditsUpdated();
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Could not start the video. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Create video</h1>
        <p className="mt-1 text-sm text-ink-600">
          Add your product and describe the video. Each video uses {costPerGeneration} credits.
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-pin-50 text-sm text-pin-500">{error}</div>
      )}

      <form
        onSubmit={handleGenerate}
        className="rounded-[24px] bg-panel border border-line-subtle p-5 sm:p-6 space-y-4"
      >
        <div>
          <label className="block text-sm font-medium mb-1.5">Product</label>
          <select
            value={selectedProductId}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedProductId(val);
              const found = products.find((p) => p.id === val);
              if (found?.ad_brief) setAdBrief(found.ad_brief);
              if (found) {
                setProductName(found.name);
                setProductDescription(found.description || '');
              }
            }}
            className="w-full px-4 py-3 rounded-2xl bg-wash border border-line-subtle"
          >
            <option value="new">New product</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {selectedProductId === 'new' && (
          <>
            <div>
              <label className="block text-sm font-medium mb-1.5">Product name</label>
              <input
                required
                maxLength={120}
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
                className="w-full px-4 py-3 rounded-2xl bg-wash border border-line-subtle"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">Short description</label>
              <input
                maxLength={2000}
                value={productDescription}
                onChange={(e) => setProductDescription(e.target.value)}
                className="w-full px-4 py-3 rounded-2xl bg-wash border border-line-subtle"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">Product photo (optional)</label>
              <label className="inline-flex cursor-pointer px-4 py-2.5 rounded-full bg-wash text-sm font-semibold">
                Choose photo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileInspect}
                  className="hidden"
                />
              </label>
              {thumbnailName && (
                <p className="mt-2 text-sm text-ink-600">{thumbnailName}</p>
              )}
              {fileError && <p className="mt-2 text-sm text-pin-500">{fileError}</p>}
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-medium mb-1.5">Shape</label>
            <div className="flex gap-2">
              {(['16:9', '9:16', '1:1'] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectRatio(ratio)}
                  className={`flex-1 py-2 rounded-full text-sm font-semibold ${
                    aspectRatio === ratio ? 'bg-white text-black' : 'bg-wash text-ink-600'
                  }`}
                >
                  {ratio === '16:9' ? 'Wide' : ratio === '9:16' ? 'Tall' : 'Square'}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1.5">Length</label>
            <div className="flex gap-2">
              {[15, 30].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setTargetDurationSec(sec)}
                  className={`flex-1 py-2 rounded-full text-sm font-semibold ${
                    targetDurationSec === sec ? 'bg-white text-black' : 'bg-wash text-ink-600'
                  }`}
                >
                  {sec} sec
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1.5">What should the video show?</label>
          <textarea
            rows={4}
            required
            minLength={10}
            maxLength={2000}
            value={adBrief}
            onChange={(e) => setAdBrief(e.target.value)}
            className="w-full p-4 rounded-2xl bg-wash border border-line-subtle text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={submitting || Boolean(fileError)}
          className="w-full py-3 rounded-full bg-white text-black text-sm font-semibold disabled:opacity-50"
        >
          {submitting ? 'Starting...' : 'Generate'}
        </button>
      </form>
    </div>
  );
};
