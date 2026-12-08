import * as Sentry from '@sentry/nextjs'
import { supabaseAdmin } from '@/lib/supabase-admin'

// Server-only helpers (deliberately not a 'use server' module).
//
// Per-user smart-fill rate limit: at most SMART_FILL_DAILY_LIMIT attempts in
// any rolling 24 hours (default 20). Every attempt that gets past the limit is
// logged to smart_fill_events, success or failure; blocked attempts are not.

const DEFAULT_DAILY_LIMIT = 20
const WINDOW_MS = 24 * 60 * 60 * 1000
const MAX_URL_LENGTH = 2000
const MAX_ERROR_LENGTH = 500

export function getDailyLimit() {
    const parsed = Number.parseInt(process.env.SMART_FILL_DAILY_LIMIT ?? '', 10)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_DAILY_LIMIT
}

// Returns { allowed, used, limit }. Fails open if the count query errors, so a
// logging-table problem can't take smart-fill down; the error goes to Sentry.
export async function checkSmartFillLimit(userId) {
    const limit = getDailyLimit()
    const since = new Date(Date.now() - WINDOW_MS).toISOString()

    let count, error
    try {
        ;({ count, error } = await supabaseAdmin
            .from('smart_fill_events')
            .select('id', { count: 'exact', head: true })
            .eq('user_id', userId)
            .gte('created_at', since))
    } catch (err) {
        error = err
    }

    if (error) {
        console.error('Smart-fill rate limit check failed (allowing request):', error)
        Sentry.captureException(new Error(`Smart-fill rate limit check failed: ${error.message}`), {
            tags: { area: 'smart-fill', stage: 'rate-limit-check' },
            extra: { supabaseError: error },
        })
        return { allowed: true, used: null, limit }
    }

    const used = count ?? 0
    return { allowed: used < limit, used, limit }
}

// Never throws: a logging failure must not break smart-fill.
export async function logSmartFillEvent(userId, url, result) {
    try {
        const { error } = await supabaseAdmin.from('smart_fill_events').insert({
            user_id: userId,
            url: url ? url.slice(0, MAX_URL_LENGTH) : null,
            success: Boolean(result?.success),
            error: result?.error ? String(result.error).slice(0, MAX_ERROR_LENGTH) : null,
        })
        if (error) throw new Error(`Smart-fill event insert failed: ${error.message}`)
    } catch (err) {
        console.error('Failed to log smart-fill event:', err)
        Sentry.captureException(err, { tags: { area: 'smart-fill', stage: 'log-event' } })
    }
}
