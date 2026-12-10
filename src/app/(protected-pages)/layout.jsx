import React from 'react'
import { auth } from '@clerk/nextjs/server'
import PostLoginLayout from '@/components/layouts/PostLoginLayout'
import { OnboardingStatusProvider } from '@/lib/contexts/OnboardingStatusContext'
import { loadOnboardingStatus } from '@/server/lib/onboarding'

const Layout = async ({ children }) => {
    const { userId } = await auth()
    const onboardingStatus = await loadOnboardingStatus(userId)

    return (
        <OnboardingStatusProvider status={onboardingStatus}>
            <PostLoginLayout>{children}</PostLoginLayout>
        </OnboardingStatusProvider>
    )
}

export default Layout
