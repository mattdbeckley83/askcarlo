-- Migration 011: drop leftover chat, token, Stripe/subscription and referral objects
--
-- The app stopped reading or writing all of these in the rebuild
-- (PR #1, rebuild/remove-ai-tokens). Order follows docs/REBUILD_AUDIT.md D.6.
-- Kept on purpose: users.ai_context, users.onboarding_completed,
-- user_activities.notes, smart_fill_events.
--
-- Before applying, the dropped tables, the dropped users columns and the
-- dropped function/view definitions were exported to CSV (no full pg_dump).
-- Runs as one transaction: any error rolls everything back.

BEGIN;

-- 1. Token reward trigger on users (fires on onboarding milestones)
DROP TRIGGER onboarding_token_rewards ON public.users;
DROP FUNCTION public.award_onboarding_tokens();

-- 2. Token summary view
DROP VIEW public.user_token_summary;

-- 3. Token functions (exact signatures)
DROP FUNCTION public.deduct_tokens(text, integer, text, text, jsonb, uuid, uuid, uuid);
DROP FUNCTION public.add_tokens(text, integer, text, text, text, jsonb);
DROP FUNCTION public.has_sufficient_tokens(text, integer);
DROP FUNCTION public.get_token_balance(text);

-- 4. Chat, token ledger and referral tables (children before parents)
DROP TABLE public.message_feedback;
DROP TABLE public.token_transactions;
DROP TABLE public.conversation_messages;
DROP TABLE public.conversations;
DROP TABLE public.referrals;

-- 5. users: constraints first, then columns (their indexes go with them:
--    idx_users_stripe_customer_id, idx_users_token_balance,
--    users_referral_code_key)
ALTER TABLE public.users
    DROP CONSTRAINT token_balance_non_negative,
    DROP CONSTRAINT users_subscription_plan_check,
    DROP CONSTRAINT users_subscription_status_check,
    DROP CONSTRAINT users_referral_code_key;

ALTER TABLE public.users
    DROP COLUMN referral_code,
    DROP COLUMN has_used_carlo_chat,
    DROP COLUMN first_carlo_chat_at,
    DROP COLUMN monthly_carlo_conversations,
    DROP COLUMN carlo_conversation_reset_at,
    DROP COLUMN trial_ends_at,
    DROP COLUMN subscription_ends_at,
    DROP COLUMN subscription_plan,
    DROP COLUMN subscription_status,
    DROP COLUMN stripe_customer_id,
    DROP COLUMN stripe_subscription_id,
    DROP COLUMN token_balance,
    DROP COLUMN token_balance_updated_at,
    DROP COLUMN total_tokens_purchased,
    DROP COLUMN total_tokens_used,
    DROP COLUMN total_tokens_earned,
    DROP COLUMN last_token_purchase_at;

COMMIT;
