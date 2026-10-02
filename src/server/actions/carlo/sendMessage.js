'use server'

import { auth } from '@clerk/nextjs/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { revalidatePath } from 'next/cache'
import Anthropic from '@anthropic-ai/sdk'
import { hasSufficientTokens, deductTokens, calculateTokensFromCost } from '../tokens/tokenActions'
import { getResend } from '@/lib/resend'
import { CHAT_MODEL } from '@/lib/ai/models'
import { reportAnthropicError } from '@/lib/ai/errors'

const anthropic = new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
})

const isDev = process.env.NODE_ENV !== 'production'

function carloLog(...args) {
    if (isDev) console.log(...args)
}

function carloGroup(label) {
    if (isDev) console.group(label)
}

function carloGroupEnd() {
    if (isDev) console.groupEnd()
}

async function getUserProfileContext(userId) {
    carloGroup('--- USER PROFILE CONTEXT ---')

    let profileParts = []

    // Fetch user's activities with notes
    const { data: userActivities } = await supabaseAdmin
        .from('user_activities')
        .select(`
            notes,
            activities (name)
        `)
        .eq('user_id', userId)

    carloLog('User activities fetched:', userActivities?.length || 0, userActivities)

    if (userActivities && userActivities.length > 0) {
        let activitiesContext = 'USER\'S ACTIVITIES & PREFERENCES:\n'
        userActivities.forEach((ua) => {
            const activityName = ua.activities?.name
            if (activityName) {
                if (ua.notes && ua.notes.trim()) {
                    activitiesContext += `- ${activityName}: "${ua.notes.trim()}"\n`
                } else {
                    activitiesContext += `- ${activityName}: (no additional details)\n`
                }
            }
        })
        profileParts.push(activitiesContext)
    }

    // Fetch user's ai_context
    const { data: userData } = await supabaseAdmin
        .from('users')
        .select('ai_context')
        .eq('id', userId)
        .single()

    carloLog('User ai_context:', userData?.ai_context)

    if (userData?.ai_context && userData.ai_context.trim()) {
        profileParts.push(`ADDITIONAL USER CONTEXT:\n"${userData.ai_context.trim()}"`)
    }

    carloLog('Profile context parts:', profileParts.length)
    carloGroupEnd()

    return profileParts.length > 0 ? profileParts.join('\n\n') : null
}

async function getSelectedContext(userId, context = {}) {
    const { gearIds = [], foodIds = [], tripIds = [], activityIds = [] } = context
    const hasContext = gearIds.length > 0 || foodIds.length > 0 || tripIds.length > 0 || activityIds.length > 0

    carloGroup('--- CONTEXT SELECTION ---')
    carloLog('Selected gear IDs:', gearIds)
    carloLog('Selected food IDs:', foodIds)
    carloLog('Selected trip IDs:', tripIds)
    carloLog('Selected activity IDs:', activityIds)
    carloLog('Has any context:', hasContext)

    if (!hasContext) {
        carloLog('No context selected - skipping data fetch')
        carloGroupEnd()
        return null
    }

    carloGroupEnd()
    carloGroup('--- FETCHED CONTEXT ---')

    let contextParts = []

    // Fetch selected gear items
    if (gearIds.length > 0) {
        const { data: gearItems } = await supabaseAdmin
            .from('items')
            .select(`
                name,
                brand,
                weight,
                weight_unit,
                description,
                categories (name)
            `)
            .eq('user_id', userId)
            .in('id', gearIds)
            .order('name')

        carloLog('Gear items fetched:', gearItems?.length || 0, gearItems)

        if (gearItems && gearItems.length > 0) {
            let gearContext = 'USER\'S GEAR INVENTORY:\n'
            gearItems.forEach((item) => {
                const category = item.categories?.name || 'uncategorized'
                const weight = item.weight ? `${item.weight} ${item.weight_unit}` : 'no weight'
                const brand = item.brand ? ` (${item.brand})` : ''
                gearContext += `- ${item.name}${brand}: ${category}, ${weight}\n`
            })
            contextParts.push(gearContext)
        }
    }

    // Fetch selected food items
    if (foodIds.length > 0) {
        const { data: foodItems } = await supabaseAdmin
            .from('items')
            .select(`
                name,
                brand,
                weight,
                weight_unit,
                description,
                calories,
                categories (name)
            `)
            .eq('user_id', userId)
            .in('id', foodIds)
            .order('name')

        carloLog('Food items fetched:', foodItems?.length || 0, foodItems)

        if (foodItems && foodItems.length > 0) {
            let foodContext = 'USER\'S FOOD INVENTORY:\n'
            foodItems.forEach((item) => {
                const category = item.categories?.name || 'uncategorized'
                const weight = item.weight ? `${item.weight} ${item.weight_unit}` : 'no weight'
                const brand = item.brand ? ` (${item.brand})` : ''
                const calories = item.calories ? `, ${item.calories} cal` : ''
                foodContext += `- ${item.name}${brand}: ${category}, ${weight}${calories}\n`
            })
            contextParts.push(foodContext)
        }
    }

    // Fetch selected trips with their items
    if (tripIds.length > 0) {
        const { data: trips } = await supabaseAdmin
            .from('trips')
            .select(`
                name,
                start_date,
                end_date,
                notes,
                water_volume,
                water_unit,
                distance_miles,
                total_ascent_ft,
                total_descent_ft,
                max_elevation_ft,
                min_elevation_ft,
                trail_url,
                activities (name),
                trip_items (
                    quantity,
                    is_worn,
                    is_consumable,
                    items (
                        name,
                        brand,
                        weight,
                        weight_unit,
                        calories,
                        categories (name),
                        item_types (name)
                    )
                )
            `)
            .eq('user_id', userId)
            .in('id', tripIds)

        carloLog('Trips fetched:', trips?.length || 0, trips)

        if (trips && trips.length > 0) {
            let tripsContext = 'SELECTED TRIPS:\n'
            trips.forEach((trip) => {
                const activity = trip.activities?.name || 'general'
                const dates = trip.start_date
                    ? `${trip.start_date}${trip.end_date ? ' to ' + trip.end_date : ''}`
                    : 'no dates set'
                tripsContext += `\n${trip.name} (${activity}, ${dates}):\n`

                // Trail metrics
                const trailStats = []
                if (trip.distance_miles) trailStats.push(`${trip.distance_miles} mi`)
                if (trip.total_ascent_ft) trailStats.push(`${trip.total_ascent_ft.toLocaleString()} ft elevation gain`)
                if (trip.total_descent_ft) trailStats.push(`${trip.total_descent_ft.toLocaleString()} ft elevation loss`)
                if (trip.max_elevation_ft) trailStats.push(`max elevation ${trip.max_elevation_ft.toLocaleString()} ft`)
                if (trip.min_elevation_ft) trailStats.push(`min elevation ${trip.min_elevation_ft.toLocaleString()} ft`)
                if (trailStats.length > 0) {
                    tripsContext += `  Trail: ${trailStats.join(', ')}\n`
                }

                if (trip.notes) {
                    tripsContext += `  Notes: ${trip.notes}\n`
                }

                if (trip.water_volume) {
                    tripsContext += `  Water: ${trip.water_volume} ${trip.water_unit || 'L'}\n`
                }

                if (trip.trip_items && trip.trip_items.length > 0) {
                    tripsContext += '  Items:\n'
                    trip.trip_items.forEach((ti) => {
                        const item = ti.items
                        if (item) {
                            const type = item.item_types?.name || 'unknown'
                            const weight = item.weight ? `${item.weight} ${item.weight_unit}` : 'no weight'
                            const qty = ti.quantity > 1 ? ` x${ti.quantity}` : ''
                            const flags = []
                            if (ti.is_worn) flags.push('worn')
                            if (ti.is_consumable) flags.push('consumable')
                            const flagStr = flags.length > 0 ? ` [${flags.join(', ')}]` : ''
                            tripsContext += `    - ${item.name}${qty}: ${type}, ${weight}${flagStr}\n`
                        }
                    })
                }
            })
            contextParts.push(tripsContext)
        }
    }

    // Fetch selected activities
    if (activityIds.length > 0) {
        const { data: activities } = await supabaseAdmin
            .from('activities')
            .select('name, description')
            .in('id', activityIds)

        carloLog('Activities fetched:', activities?.length || 0, activities)

        if (activities && activities.length > 0) {
            let activitiesContext = 'ACTIVITY FOCUS:\n'
            activities.forEach((act) => {
                activitiesContext += `- ${act.name}`
                if (act.description) activitiesContext += `: ${act.description}`
                activitiesContext += '\n'
            })
            contextParts.push(activitiesContext)
        }
    }

    carloLog('Final context parts:', contextParts.length)
    carloGroupEnd()
    return contextParts.length > 0 ? contextParts.join('\n') : null
}

function buildSystemPrompt(profileContext, selectedContext) {
    const basePrompt = `You are Carlo, an AI backpacking advisor.

Your expertise includes:
- Gear selection and optimization for different conditions
- Weight reduction strategies (ultralight backpacking principles)
- Trip planning and preparation
- Food and nutrition for backpacking
- Safety and Leave No Trace principles
- Trail recommendations

Be helpful, concise, and practical.`

    let contextSections = []

    // Add profile context (always available if user has set it)
    if (profileContext) {
        contextSections.push(profileContext)
    }

    // Add selected context (gear, food, trips selected for this conversation)
    if (selectedContext) {
        contextSections.push(selectedContext)
    }

    if (contextSections.length > 0) {
        return `${basePrompt}

The user has shared the following context:

${contextSections.join('\n\n')}

When discussing gear, trips, or giving recommendations, reference this specific context. Provide personalized recommendations based on what they've shared about their preferences, activities, and situation.

Remember to:
- Be conversational but informative
- Provide specific, actionable advice
- Reference the shared context when relevant
- Ask clarifying questions if needed
- Keep responses focused and not too long`
    }

    return `${basePrompt}

The user has not shared any gear or trip context yet. You can still provide general backpacking advice, but note that you don't have visibility into their specific gear or trips.

If the conversation would benefit from knowing their gear or trip details, you can suggest they add context using the context picker below the chat.

Remember to:
- Be conversational but informative
- Provide general backpacking advice
- Ask clarifying questions to understand their needs
- Keep responses focused and not too long`
}

async function generateTitle(userMessage, assistantMessage) {
    try {
        const response = await anthropic.messages.create({
            model: CHAT_MODEL,
            max_tokens: 50,
            // Thinking off (Sonnet 5.5 defaults to adaptive) so content[0] stays the text block
            thinking: { type: 'between_tools' },
            messages: [
                {
                    role: 'user',
                    content: `Generate a very short title (3-5 words max) for this conversation. Just respond with the title, nothing else.

User asked: "${userMessage.substring(0, 200)}"
Assistant replied about: "${assistantMessage.substring(0, 200)}"`
                }
            ],
        })
        return response.content[0].text.trim()
    } catch (error) {
        reportAnthropicError(error, { stage: 'generateTitle', model: CHAT_MODEL })
        return 'New Conversation'
    }
}

export async function sendMessage(conversationId, userMessage, context = {}) {
    const startTime = Date.now()
    carloGroup('--- CARLO DEBUG START ---')
    carloLog('Timestamp:', new Date().toISOString())
    carloLog('User message:', userMessage)
    carloLog('Conversation ID:', conversationId)
    carloLog('Context:', context)

    const { userId } = await auth()

    if (!userId) {
        carloLog('Error: Unauthorized')
        carloGroupEnd()
        return { error: 'Unauthorized' }
    }

    carloLog('User ID:', userId)

    // Check token balance
    const tokenCheck = await hasSufficientTokens()
    carloLog('Token check:', tokenCheck)

    if (!tokenCheck.allowed) {
        carloLog('Insufficient tokens:', tokenCheck.balance)
        carloGroupEnd()
        return {
            error: 'insufficient_tokens',
            message: 'You need tokens to send messages. Purchase more tokens to continue.',
            balance: tokenCheck.balance,
        }
    }

    if (!conversationId || !userMessage?.trim()) {
        carloLog('Error: Missing required fields')
        carloGroupEnd()
        return { error: 'Conversation ID and message are required' }
    }

    // Verify user owns this conversation
    const { data: conversation, error: convError } = await supabaseAdmin
        .from('conversations')
        .select('*')
        .eq('id', conversationId)
        .eq('user_id', userId)
        .single()

    if (convError || !conversation) {
        return { error: 'Conversation not found' }
    }

    // Get existing messages for context
    const { data: existingMessages } = await supabaseAdmin
        .from('conversation_messages')
        .select('role, content')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true })

    // Save user message
    const { error: userMsgError } = await supabaseAdmin
        .from('conversation_messages')
        .insert({
            conversation_id: conversationId,
            role: 'user',
            content: userMessage.trim(),
        })

    if (userMsgError) {
        console.error('Error saving user message:', userMsgError)
        return { error: 'Failed to save message' }
    }

    try {
        // Get user profile context (activities with notes, ai_context)
        const profileContext = await getUserProfileContext(userId)

        // Get selected context for system prompt (gear, food, trips, activities)
        const selectedContext = await getSelectedContext(userId, context)

        // Build system prompt with both contexts
        const systemPrompt = buildSystemPrompt(profileContext, selectedContext)

        carloGroup('--- SYSTEM PROMPT ---')
        carloLog(systemPrompt)
        carloGroupEnd()

        // Build messages array for Claude
        const messages = [
            ...(existingMessages || []).map((msg) => ({
                role: msg.role,
                content: msg.content,
            })),
            { role: 'user', content: userMessage.trim() },
        ]

        carloGroup('--- API REQUEST ---')
        carloLog('Model:', CHAT_MODEL)
        carloLog('Max tokens:', 2048)
        carloLog('Messages count:', messages.length)
        carloLog('Messages:', messages)
        carloGroupEnd()

        const apiStartTime = Date.now()

        // Call Claude API
        const response = await anthropic.messages.create({
            model: CHAT_MODEL,
            max_tokens: 2048,
            // Thinking off (Sonnet 5.5 defaults to adaptive) so content[0] stays the text block
            thinking: { type: 'between_tools' },
            system: systemPrompt,
            messages: messages,
        })

        const apiLatency = Date.now() - apiStartTime
        const assistantMessage = response.content[0].text

        carloGroup('--- API RESPONSE ---')
        carloLog('Response latency (ms):', apiLatency)
        carloLog('Response content:', assistantMessage)
        carloLog('Usage:', response.usage)
        carloGroupEnd()

        // Calculate and deduct tokens based on actual API usage
        const { tokens: tokensUsed, costCents } = await calculateTokensFromCost(
            response.usage.input_tokens,
            response.usage.output_tokens
        )
        carloLog('Tokens to deduct:', tokensUsed, 'Cost cents:', costCents)

        const deductResult = await deductTokens(
            tokensUsed,
            'usage_chat',
            `Carlo chat: ${userMessage.substring(0, 50)}${userMessage.length > 50 ? '...' : ''}`,
            Math.round(costCents * 100), // Store as integer (hundredths of a cent)
            response.usage.input_tokens,
            response.usage.output_tokens
        )

        if (deductResult.error) {
            console.error('Error deducting tokens:', deductResult.error)
            // Continue anyway - message was already sent, don't fail the request
        }

        carloLog('Token deduction result:', deductResult)

        // Save assistant response
        const { error: assistantMsgError } = await supabaseAdmin
            .from('conversation_messages')
            .insert({
                conversation_id: conversationId,
                role: 'assistant',
                content: assistantMessage,
            })

        if (assistantMsgError) {
            console.error('Error saving assistant message:', assistantMsgError)
            return { error: 'Failed to save response' }
        }

        // Generate title if this is the first message exchange
        if (!conversation.title && (!existingMessages || existingMessages.length === 0)) {
            const title = await generateTitle(userMessage, assistantMessage)
            await supabaseAdmin
                .from('conversations')
                .update({ title, updated_at: new Date().toISOString() })
                .eq('id', conversationId)
        } else {
            // Update conversation timestamp
            await supabaseAdmin
                .from('conversations')
                .update({ updated_at: new Date().toISOString() })
                .eq('id', conversationId)
        }

        // Update milestone flag if this is user's first Carlo chat
        const { data: user } = await supabaseAdmin
            .from('users')
            .select('has_used_carlo_chat, onboarding_completed, email, first_name, last_name')
            .eq('id', userId)
            .single()

        let finalBalance = deductResult.newBalance
        let tokensAwarded = 0

        if (user && !user.has_used_carlo_chat) {
            await supabaseAdmin
                .from('users')
                .update({
                    has_used_carlo_chat: true,
                    first_carlo_chat_at: new Date().toISOString(),
                })
                .eq('id', userId)

            // Re-fetch balance + onboarding status — the BEFORE UPDATE trigger added 50 tokens
            const { data: refreshed } = await supabaseAdmin
                .from('users')
                .select('token_balance, onboarding_completed')
                .eq('id', userId)
                .single()

            if (refreshed) finalBalance = refreshed.token_balance
            tokensAwarded = 50

            if (!user.onboarding_completed && refreshed?.onboarding_completed) {
                try {
                    const resend = getResend()
                    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Unknown'
                    const time = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })
                    await resend.emails.send({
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
                } catch (notifyError) {
                    console.error('Error sending onboarding notification:', notifyError)
                }
            }
        }

        revalidatePath('/conversations')
        revalidatePath('/home')

        const totalTime = Date.now() - startTime
        carloLog('Total request time (ms):', totalTime)
        carloLog('--- CARLO DEBUG END ---')
        carloGroupEnd()

        return {
            success: true,
            message: assistantMessage,
            tokensUsed,
            newBalance: finalBalance,
            ...(tokensAwarded > 0 && { tokensAwarded }),
        }
    } catch (error) {
        console.error('--- CARLO ERROR ---')
        reportAnthropicError(error, { stage: 'sendMessage', model: CHAT_MODEL })
        carloGroupEnd()
        return { error: 'Failed to get response from Carlo. Please try again.' }
    }
}
