'use client'

import toast from '@/components/ui/toast'
import Notification from '@/components/ui/Notification'

// Client feedback after a server action that may complete an onboarding step.
// `onboarding` is the object returned by completeOnboardingStep() on the server.
//
// - Final step just completed: go to the home dashboard so the user sees it's done.
// - Earlier step just completed: success toast with "Back to Getting Started".
// - Otherwise (step already done, or onboarding already finished): nothing.
//
// Returns true when it navigated away, so callers can skip their own follow-up.
// The toast renders in its own React root (no router context), so the caller
// passes its router in.
export function handleOnboardingProgress(onboarding, router, stepTitle) {
    if (!onboarding) return false

    if (onboarding.onboardingJustCompleted) {
        toast.push(
            <Notification title="You're all set!" type="success" duration={5000} closable>
                Getting Started is complete. Welcome to your dashboard.
            </Notification>,
            { placement: 'top-center' }
        )
        router.push('/home')
        return true
    }

    if (onboarding.stepJustCompleted && !onboarding.onboardingCompleted) {
        toast.push(
            <Notification title={stepTitle} type="success" duration={6000} closable>
                <button
                    type="button"
                    className="mt-1 text-sm font-semibold text-[#fe7f2d] hover:underline"
                    onClick={() => {
                        toast.removeAll()
                        router.push('/home')
                    }}
                >
                    Back to Getting Started →
                </button>
            </Notification>,
            { placement: 'top-center' }
        )
    }

    return false
}
