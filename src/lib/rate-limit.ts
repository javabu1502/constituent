// Sliding window rate limiter using in-memory Map
// Works per-instance on Vercel — not globally distributed, but still effective

interface RateLimitEntry {
  timestamps: number[];
}

interface RateLimitConfig {
  windowMs: number;     // e.g. 60_000 (1 minute)
  maxRequests: number;  // e.g. 10
}

// Periodic cleanup to prevent memory leaks (every 5 minutes)
const CLEANUP_INTERVAL = 5 * 60 * 1000;

export function rateLimit(config: RateLimitConfig) {
  // Each limiter gets its own store. A single shared map keyed by IP would
  // make every limiter count every other limiter's traffic for that IP
  // (e.g. 20 chat requests tripping the 5/min generation limiter).
  const store = new Map<string, RateLimitEntry>();
  let lastCleanup = Date.now();

  function cleanup(windowMs: number) {
    const now = Date.now();
    if (now - lastCleanup < CLEANUP_INTERVAL) return;
    lastCleanup = now;
    for (const [key, entry] of store) {
      entry.timestamps = entry.timestamps.filter(t => now - t < windowMs);
      if (entry.timestamps.length === 0) store.delete(key);
    }
  }

  return {
    check(ip: string): { success: boolean; retryAfter?: number } {
      cleanup(config.windowMs);
      const now = Date.now();
      const entry = store.get(ip) ?? { timestamps: [] };

      // Remove timestamps outside the window
      entry.timestamps = entry.timestamps.filter(t => now - t < config.windowMs);

      if (entry.timestamps.length >= config.maxRequests) {
        const oldestInWindow = entry.timestamps[0];
        const retryAfter = Math.ceil((oldestInWindow + config.windowMs - now) / 1000);
        return { success: false, retryAfter };
      }

      entry.timestamps.push(now);
      store.set(ip, entry);
      return { success: true };
    },
  };
}

// Helper to extract client IP on Vercel
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return '127.0.0.1';
}

// Pre-configured limiters for different route tiers

// Per-minute burst limiters
export const chatLimiter = rateLimit({ windowMs: 60_000, maxRequests: 90 });       // streaming; per IP, so a room on one Wi-Fi must fit
export const researchLimiter = rateLimit({ windowMs: 60_000, maxRequests: 10 });    // streaming research
export const generateLimiter = rateLimit({ windowMs: 60_000, maxRequests: 5 });     // expensive generation
export const summaryLimiter = rateLimit({ windowMs: 60_000, maxRequests: 15 });     // has Supabase cache
export const writeLimiter = rateLimit({ windowMs: 60_000, maxRequests: 40 });      // track-send, message-feedback, participate, stories; per IP
export const routeLimiter = rateLimit({ windowMs: 60_000, maxRequests: 20 });      // routing decision (two haiku calls at most)
export const lookupLimiter = rateLimit({ windowMs: 60_000, maxRequests: 15 });     // representatives
// Legislator activity: one call per legislator page, each an uncached Open
// States call plus two Google News RSS calls. A person reads a handful of
// legislators; the crawl that emptied the LegiScan allowance walked about
// 7,000 of them. Set above the shared-office case on purpose, because going
// over serves cached data rather than failing.
export const activityLimiter = rateLimit({ windowMs: 60_000, maxRequests: 30 });
export const profileLimiter = rateLimit({ windowMs: 60_000, maxRequests: 10 });    // profile, campaigns

// NOTE: Daily AI cost caps are enforced durably in the database via
// `enforceDailyQuota` in @/lib/usage-quota — not here. In-memory counters
// don't hold across Vercel's serverless instances, so they can't reliably
// cap spend. The per-minute burst limiters above are still per-instance,
// which is fine for throttling bursts.
