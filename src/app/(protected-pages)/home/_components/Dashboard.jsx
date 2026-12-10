'use client'

import OnboardingChecklist from './OnboardingChecklist'
import DashboardOverview from './DashboardOverview'
import { useOnboardingStatus } from '@/lib/contexts/OnboardingStatusContext'

export default function Dashboard() {
    const onboardingStatus = useOnboardingStatus()
    const isOnboardingComplete = onboardingStatus?.isComplete ?? false

    return (
        <div className="flex flex-col gap-6">
            {/* Getting Started Checklist - only show if not complete */}
            {!isOnboardingComplete && (
                <OnboardingChecklist onboardingStatus={onboardingStatus} />
            )}

            {/* Dashboard Overview + charts - only show once onboarding is complete */}
            {isOnboardingComplete && (
                <DashboardOverview />
            )}
        </div>
    )
}
