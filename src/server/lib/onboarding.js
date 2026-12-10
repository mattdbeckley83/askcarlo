import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getResend } from '@/lib/resend'

// The three onboarding steps and the users columns that record them.
const STEPS = {
    profile: { flag: 'has_completed_profile', at: 'profile_completed_at' },
    gear: { flag: 'has_added_gear', at: 'first_gear_added_at' },
    trip: { flag: 'has_added_trip', at: 'first_trip_added_at' },
}

// Single source of truth for onboarding status: the 3 milestone flags plus
// onboarding_completed. Loaded by the protected layout and exposed to client
// components (sidebar progress, home checklist) through OnboardingStatusContext.
export async function loadOnboardingStatus(userId) {
    const empty = {
        hasCompletedProfile: false,
        hasAddedGear: false,
        hasAddedTrip: false,
        isComplete: false,
    }
    if (!userId) return empty

    const { data, error } = await supabaseAdmin
        .from('users')
        .select('has_completed_profile, has_added_gear, has_added_trip, onboarding_completed')
        .eq('id', userId)
        .maybeSingle()

    if (error) console.error('loadOnboardingStatus: failed to load user', error)
    if (!data) return empty

    const hasCompletedProfile = Boolean(data.has_completed_profile)
    const hasAddedGear = Boolean(data.has_added_gear)
    const hasAddedTrip = Boolean(data.has_added_trip)
    return {
        hasCompletedProfile,
        hasAddedGear,
        hasAddedTrip,
        isComplete:
            Boolean(data.onboarding_completed) ||
            (hasCompletedProfile && hasAddedGear && hasAddedTrip),
    }
}

// Record that a user did an onboarding step ('profile' | 'gear' | 'trip').
// Must be called from a server action. Returns what the client needs to give
// feedback:
//   stepJustCompleted:       this call set the step's flag (first time)
//   onboardingCompleted:     all steps are now done
//   onboardingJustCompleted: this call finished onboarding
// When anything changed, the whole protected layout is revalidated, so the
// sidebar progress and home checklist update in the action's response without
// a reload.
export async function completeOnboardingStep(userId, step) {
    const none = { stepJustCompleted: false, onboardingCompleted: false, onboardingJustCompleted: false }
    const cols = STEPS[step]
    if (!userId || !cols) return none

    let stepJustCompleted = false
    try {
        // Conditional UPDATE: only the first request to set the flag gets a row back.
        const { data, error } = await supabaseAdmin
            .from('users')
            .update({ [cols.flag]: true, [cols.at]: new Date().toISOString() })
            .eq('id', userId)
            .or(`${cols.flag}.is.null,${cols.flag}.eq.false`)
            .select('id')
        if (error) console.error(`completeOnboardingStep(${step}): failed to set ${cols.flag}`, error)
        stepJustCompleted = Boolean(data?.length)
    } catch (err) {
        console.error(`completeOnboardingStep(${step}): unexpected error`, err)
    }

    const result = await checkAndCompleteOnboarding(userId)
    const onboardingJustCompleted = Boolean(result.justCompleted)

    if (stepJustCompleted || onboardingJustCompleted) {
        revalidatePath('/', 'layout')
    }

    return {
        stepJustCompleted,
        onboardingCompleted: Boolean(result.completed),
        onboardingJustCompleted,
    }
}

// Server-only helper (deliberately not a 'use server' action, so it can't be
// called from the client).
//
// Onboarding has 3 milestones: profile/activities, first gear item, first trip.
// When all three are set and onboarding_completed is still false, flip it to
// true and send the admin "Onboarding complete" email.
//
// "Exactly once" is guaranteed by the conditional UPDATE: only the request whose
// UPDATE actually matches a not-yet-completed row gets a row back and sends
// the email. Concurrent callers race on the row, not on a prior read.
export async function checkAndCompleteOnboarding(userId) {
    if (!userId) return { completed: false }

    try {
        const { data: user, error } = await supabaseAdmin
            .from('users')
            .select('has_completed_profile, has_added_gear, has_added_trip, onboarding_completed, email, first_name, last_name')
            .eq('id', userId)
            .single()

        if (error || !user) {
            console.error('checkAndCompleteOnboarding: failed to load user', error)
            return { completed: false }
        }

        if (user.onboarding_completed) return { completed: true, justCompleted: false }

        const allDone = user.has_completed_profile && user.has_added_gear && user.has_added_trip
        if (!allDone) return { completed: false }

        const { data: flipped, error: updateError } = await supabaseAdmin
            .from('users')
            .update({ onboarding_completed: true })
            .eq('id', userId)
            .or('onboarding_completed.is.null,onboarding_completed.eq.false')
            .select('id')

        if (updateError) {
            console.error('checkAndCompleteOnboarding: failed to set onboarding_completed', updateError)
            return { completed: false }
        }

        // Another request completed onboarding first — it sends the email.
        if (!flipped || flipped.length === 0) return { completed: true, justCompleted: false }

        await sendOnboardingCompleteEmail(user)
        return { completed: true, justCompleted: true }
    } catch (err) {
        console.error('checkAndCompleteOnboarding: unexpected error', err)
        return { completed: false }
    }
}

async function sendOnboardingCompleteEmail(user) {
    try {
        const resend = getResend()
        const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Unknown'
        const time = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })
        // Resend returns { data, error } rather than throwing on API errors
        const { error } = await resend.emails.send({
            from: 'matt@askcarlo.ai',
            to: ['mattdbeckley@gmail.com'],
            subject: `Onboarding complete: ${name}`,
            html: `
                <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#111827;">
                    <p style="font-size:18px;font-weight:600;margin:0 0 16px;">Onboarding complete 🎉</p>
                    <table style="font-size:14px;line-height:1.8;border-collapse:collapse;width:100%;">
                        <tr><td style="color:#6b7280;padding-right:16px;">Name</td><td>${name}</td></tr>
                        <tr><td style="color:#6b7280;padding-right:16px;">Email</td><td>${user.email}</td></tr>
                        <tr><td style="color:#6b7280;padding-right:16px;">Time</td><td>${time} ET</td></tr>
                    </table>
                </div>
            `,
            text: `Onboarding complete\n\nName: ${name}\nEmail: ${user.email}\nTime: ${time} ET`,
        })
        if (error) console.error('Error sending onboarding notification:', error)
    } catch (notifyError) {
        console.error('Error sending onboarding notification:', notifyError)
    }
}
