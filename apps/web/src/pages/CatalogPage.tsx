import React, { useEffect, useState } from 'react';
import {
  ApiClientError,
  CatalogItem,
  RateLimitMeta,
  studioApi,
} from '../lib/api';

const CATEGORIES = [
  'all',
  'education',
  'stationery',
  'beverage',
  'home',
  'apparel',
  'art',
] as const;

export const CatalogPage: React.FC = () => {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [category, setCategory] = useState<string>('all');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [rateMeta, setRateMeta] = useState<RateLimitMeta | null>(null);
  const [clientKind, setClientKind] = useState<string>('browser');
  const [rateLimitError, setRateLimitError] = useState<string | null>(null);

  const fetchCatalog = async (targetPage: number, targetCategory: string) => {
    setRateLimitError(null);
    try {
      const { data, meta } = await studioApi.getCatalog({
        page: targetPage,
        pageSize: 6,
        category: targetCategory === 'all' ? undefined : targetCategory,
      });
      setItems(data.items);
      setPage(data.pagination.page);
      setTotalPages(data.pagination.totalPages || 1);
      setTotalItems(data.pagination.total);
      setClientKind(data.telemetry.clientKind);
      setRateMeta(meta);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setRateMeta(err.rateLimit);
        setRateLimitError(`HTTP ${err.status} (${err.code}): ${err.message}`);
      }
    }
  };

  useEffect(() => {
    fetchCatalog(page, category);
  }, [page, category]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line-subtle pb-4">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-cobalt-600 font-semibold">
            PUBLIC READ-ONLY GALLERY // CONTROLLED SCRAPING TARGET
          </div>
          <h1 className="text-xl font-semibold text-ink-950 mt-0.5">
            K-12 Curriculum Ad Reference Catalog
          </h1>
        </div>

        {/* Live Rate-Limit Header Telemetry Box */}
        <div className="flex items-center gap-3 px-3.5 py-2 bg-surface border border-line-subtle rounded-sm text-xs font-mono">
          <div>
            <span className="text-ink-400 mr-1">LIMIT:</span>
            <span className="font-semibold text-ink-950">
              {rateMeta?.remaining ?? '—'} / {rateMeta?.limit ?? '—'}
            </span>
          </div>
          <span className="text-line-strong">|</span>
          <div>
            <span className="text-ink-400 mr-1">RESET:</span>
            <span className="text-ink-800">
              {rateMeta?.resetSeconds ?? '—'}s
            </span>
          </div>
          <span className="text-line-strong">|</span>
          <div>
            <span className="text-ink-400 mr-1">CLASS:</span>
            <span className="text-mint-700 font-semibold">{clientKind}</span>
          </div>
        </div>
      </div>

      {/* Category Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setPage(1);
                setCategory(cat);
              }}
              className={`px-3 py-1 rounded-sm text-xs font-mono uppercase transition-colors border ${
                category === cat
                  ? 'bg-ink-950 text-surface border-ink-950 font-semibold'
                  : 'bg-surface text-ink-600 border-line-subtle hover:text-ink-950'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
        <span className="text-xs font-mono text-ink-600">
          Showing {items.length} of {totalItems} synthetic templates
        </span>
      </div>

      {rateLimitError && (
        <div className="p-4 rounded-sm bg-signal-50 border border-signal-100 text-xs font-mono text-signal-600">
          {rateLimitError}
        </div>
      )}

      {/* Catalog Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((item) => (
          <article
            key={item.id}
            className="bg-surface border border-line-subtle rounded-sm p-5 flex flex-col justify-between space-y-4 hover:border-line-strong transition-colors"
          >
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-sm bg-canvas border border-line-subtle text-ink-800">
                  {item.category}
                </span>
                <span className="font-mono text-xs font-semibold text-cobalt-600">
                  {item.duration_sec}s CUT
                </span>
              </div>
              <h2 className="text-sm font-semibold text-ink-950">
                {item.title}
              </h2>
              <p className="text-xs text-ink-600 leading-relaxed">
                {item.summary}
              </p>
            </div>

            <div className="pt-3 border-t border-line-subtle flex items-center justify-between text-[11px] font-mono text-ink-400">
              <span>slug: {item.slug}</span>
              <span>PUBLIC DEMO</span>
            </div>
          </article>
        ))}
      </div>

      {/* Pagination Bar */}
      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          className="px-3 py-1.5 rounded-sm bg-surface border border-line-subtle disabled:opacity-40 text-xs font-mono text-ink-800"
        >
          &larr; Previous Page
        </button>
        <span className="text-xs font-mono text-ink-600">
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          className="px-3 py-1.5 rounded-sm bg-surface border border-line-subtle disabled:opacity-40 text-xs font-mono text-ink-800"
        >
          Next Page &rarr;
        </button>
      </div>
    </div>
  );
};
