'use client'

import { createContext, useContext } from 'react'

// Onboarding status loaded by the protected layout (server) via
// loadOnboardingStatus(). Server actions that complete a step call
// revalidatePath('/', 'layout'), which re-renders the layout and pushes the
// new value here, so every consumer updates without a reload.
const OnboardingStatusContext = createContext(null)

export function OnboardingStatusProvider({ status, children }) {
    return (
        <OnboardingStatusContext.Provider value={status}>
            {children}
        </OnboardingStatusContext.Provider>
    )
}

export function useOnboardingStatus() {
    return useContext(OnboardingStatusContext)
}
