import React, { useEffect, useState } from 'react';
import { ApiClientError, CatalogItem, studioApi } from '../lib/api';

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'education', label: 'School' },
  { id: 'stationery', label: 'Stationery' },
  { id: 'beverage', label: 'Drinks' },
  { id: 'home', label: 'Home' },
  { id: 'apparel', label: 'Clothes' },
  { id: 'art', label: 'Art' },
] as const;

const THUMBS = ['thumb-warm', 'thumb-cool', 'thumb-gold', 'thumb-rose'];

interface CatalogPageProps {
  canCreate: boolean;
  onUseIdea: (brief: string) => void;
}

export const CatalogPage: React.FC<CatalogPageProps> = ({ canCreate, onUseIdea }) => {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [category, setCategory] = useState<string>('all');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    studioApi
      .getCatalog({
        page,
        pageSize: 12,
        category: category === 'all' ? undefined : category,
      })
      .then(({ data }) => {
        setItems(data.items);
        setTotalPages(data.pagination.totalPages || 1);
        setError(null);
      })
      .catch((err) => {
        if (err instanceof ApiClientError) {
          setError(
            err.status === 429
              ? 'Too many requests. Please wait a moment and try again.'
              : err.message
          );
        }
      });
  }, [page, category]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Templates</h1>
        <p className="mt-1 text-sm text-ink-600">
          Browse sample classroom video ideas. Tap one to start from it.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => {
              setPage(1);
              setCategory(cat.id);
            }}
            className={`px-4 py-2 rounded-full text-sm font-semibold ${
              category === cat.id ? 'bg-white text-black' : 'bg-wash text-ink-600'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {error && <div className="p-4 rounded-2xl bg-pin-50 text-sm text-pin-500">{error}</div>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {items.map((item, index) => (
          <article
            key={item.id}
            className="rounded-2xl overflow-hidden bg-panel border border-line-subtle"
          >
            <div className={`h-36 ${THUMBS[index % THUMBS.length]} p-3 flex items-end`}>
              <span className="text-[11px] text-white/80">{item.duration_sec} sec</span>
            </div>
            <div className="p-3 space-y-2">
              <h2 className="text-sm font-semibold">{item.title}</h2>
              <p className="text-xs text-ink-400 leading-relaxed">{item.summary}</p>
              {canCreate && (
                <button
                  type="button"
                  onClick={() => onUseIdea(item.summary)}
                  className="text-xs font-semibold text-pin-500"
                >
                  Use this idea
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-4 py-2 rounded-full bg-wash text-sm font-semibold disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-sm text-ink-400">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="px-4 py-2 rounded-full bg-wash text-sm font-semibold disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
};
