'use server'

import { auth } from '@clerk/nextjs/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { revalidatePath } from 'next/cache'
import { completeOnboardingStep } from '@/server/lib/onboarding'

export async function updateActivities(activityIds, activityNotes = {}) {
    const { userId } = await auth()

    if (!userId) {
        return { error: 'Unauthorized' }
    }

    if (!Array.isArray(activityIds)) {
        return { error: 'Invalid activity IDs' }
    }

    try {
        let onboarding = null

        // Delete all existing user activities
        const { error: deleteError } = await supabaseAdmin
            .from('user_activities')
            .delete()
            .eq('user_id', userId)

        if (deleteError) {
            console.error('Error deleting user activities:', deleteError)
            return { error: 'Failed to update activities' }
        }

        // Insert new selections (if any)
        if (activityIds.length > 0) {
            const insertData = activityIds.map((activityId) => ({
                user_id: userId,
                activity_id: activityId,
                notes: activityNotes[activityId]?.trim() || null,
            }))

            const { error: insertError } = await supabaseAdmin
                .from('user_activities')
                .insert(insertData)

            if (insertError) {
                console.error('Error inserting user activities:', insertError)
                return { error: 'Failed to update activities' }
            }

            // Onboarding step: profile (at least one activity selected)
            onboarding = await completeOnboardingStep(userId, 'profile')
        }

        revalidatePath('/profile')
        revalidatePath('/home')
        return { success: true, onboarding }
    } catch (error) {
        console.error('Error in updateActivities:', error)
        return { error: 'An unexpected error occurred' }
    }
}
