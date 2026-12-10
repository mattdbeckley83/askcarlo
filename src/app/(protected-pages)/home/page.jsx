import Dashboard from './_components/Dashboard'

export const metadata = {
    title: 'Home | Carlo',
}

// Onboarding status comes from the protected layout (OnboardingStatusContext).
export default function HomePage() {
    return <Dashboard />
}
