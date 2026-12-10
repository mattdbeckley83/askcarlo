// Central Anthropic model config. Override per-environment via env vars
// (e.g. in Vercel) when a model is retired — no code change needed.

// Structured extraction (smart-fill)
export const EXTRACTION_MODEL = process.env.ANTHROPIC_EXTRACTION_MODEL || 'claude-haiku-4-5-20251001'
