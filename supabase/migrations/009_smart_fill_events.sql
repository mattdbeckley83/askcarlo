-- Migration 009: smart-fill rate limiting
-- One row per smart-fill attempt that passed auth + URL validation and was
-- allowed through the rate limit (i.e. could reach Perplexity/Anthropic).
-- The app counts rows per user over a rolling 24 hours against
-- SMART_FILL_DAILY_LIMIT (default 20). Blocked (rate-limited) requests are
-- not logged, so a user hitting the limit can't keep extending their window.

CREATE TABLE IF NOT EXISTS smart_fill_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    url         TEXT,
    success     BOOLEAN NOT NULL,
    error       TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Serves the rolling-window count: WHERE user_id = $1 AND created_at > now() - interval '24 hours'
CREATE INDEX IF NOT EXISTS idx_smart_fill_events_user_created
    ON smart_fill_events (user_id, created_at DESC);

-- Server-only table: the app reads/writes it exclusively through the service
-- role (supabaseAdmin), which bypasses RLS. RLS is enabled with no policies so
-- the anon/authenticated roles get no access at all.
ALTER TABLE smart_fill_events ENABLE ROW LEVEL SECURITY;
