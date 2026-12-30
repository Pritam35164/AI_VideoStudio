/**
 * Public Client Configuration Resolver
 *
 * SECURITY BOUNDARY:
 * - Only public configuration (`VITE_API_BASE_URL`, `VITE_SUPABASE_URL`,
 *   `VITE_SUPABASE_ANON_KEY`) may exist in the browser.
 * - True secrets (`SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `REDIS_PASSWORD`)
 *   and proprietary video-prompt templates reside strictly in `apps/api` and
 *   `apps/worker`.
 * - Production builds MUST route through same-origin `/api` to prevent the
 *   Friday 10:05 IST incident where a manual deploy called a loopback URL.
 */

const rawApiBase = (import.meta.env.VITE_API_BASE_URL || '/api').trim();

function validateApiBaseUrl(url: string): string {
  const normalized = url.replace(/\/$/, '') || '/api';
  if (import.meta.env.PROD) {
    const isLoopback = /localhost|127\.0\.0\.1/i.test(normalized);
    const isInsecureHttp = /^http:\/\//i.test(normalized);
    if (isLoopback || isInsecureHttp) {
      throw new Error(
        `Invalid production VITE_API_BASE_URL ("${normalized}"). Production bundles must use same-origin "/api".`
      );
    }
  }
  return normalized;
}

export const publicConfig = Object.freeze({
  apiBaseUrl: validateApiBaseUrl(rawApiBase),
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL || '',
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
});
