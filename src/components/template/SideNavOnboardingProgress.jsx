'use client'

import Link from 'next/link'
import useTheme from '@/utils/hooks/useTheme'
import { useOnboardingStatus } from '@/lib/contexts/OnboardingStatusContext'

// "Getting Started" progress card, shown in the desktop side nav and the
// mobile nav drawer until onboarding is complete.
export default function SideNavOnboardingProgress({ inDrawer = false, onNavigate }) {
    const status = useOnboardingStatus()
    const sideNavCollapse = useTheme((state) => state.layout.sideNavCollapse)

    if (!status || status.isComplete) return null
    if (sideNavCollapse && !inDrawer) return null

    const steps = [
        status.hasCompletedProfile,
        status.hasAddedGear,
        status.hasAddedTrip,
    ]
    const completedCount = steps.filter(Boolean).length
    const total = steps.length
    const progressPercent = Math.round((completedCount / total) * 100)

    return (
        <Link
            href="/home"
            onClick={onNavigate}
            className="block mx-4 mb-4 p-3 rounded-xl bg-gray-100 dark:bg-gray-700/50 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
        >
            <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Getting Started
                </span>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                    {completedCount}/{total}
                </span>
            </div>
            <div className="w-full bg-gray-200 dark:bg-gray-600 rounded-full h-1.5">
                <div
                    className="bg-[#fe7f2d] h-1.5 rounded-full transition-all"
                    style={{ width: `${progressPercent}%` }}
                />
            </div>
        </Link>
    )
}
