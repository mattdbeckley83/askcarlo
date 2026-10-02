import * as Sentry from '@sentry/nextjs'
import Anthropic from '@anthropic-ai/sdk'

// Log the full Anthropic error server-side and to Sentry.
// Callers should return a friendly message to the user, never error.message
// (it contains the raw API JSON).
export function reportAnthropicError(error, { stage, model } = {}) {
    const details = error instanceof Anthropic.APIError
        ? {
            status: error.status,
            requestId: error.requestID,
            type: error.error?.error?.type,
            body: error.error,
        }
        : {}

    console.error(`Anthropic API error [${stage}] model=${model}:`, details, error)

    Sentry.captureException(error, {
        tags: { area: 'anthropic', stage, model, status: details.status },
        extra: details,
    })
}
