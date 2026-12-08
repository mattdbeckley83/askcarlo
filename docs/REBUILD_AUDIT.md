# Rebuild Audit: Remove AI Chat + Token Payments, Keep Smart-Fill

**Date:** 2026-12-08
**Branch audited:** `fix/retired-claude-model` @ `e1f3a08a`
**Scope:** read-only inventory. No code or DB changes made.

**Sources checked:**
- App repo `askcarlo/` (all of `src/`, configs, `supabase/migrations/`)
- Marketing repo `askcarlo-marketing/` (`fac9a34`)
- **Live production schema** (Supabase project `hjgtrlosyxursmzfkliz`), queried read-only through the Supabase CLI. The repo migrations start at `003`; `users`, `conversations`, `token_transactions`, the token functions and the Stripe/subscription columns were created outside version control. Section D comes from the live DB, not the repo.

---

## 0. Summary of findings that change the plan

1. **The DB trigger has to go before the tables do.** `users` has a `BEFORE UPDATE` trigger (`onboarding_token_rewards` → `award_onboarding_tokens()`). It writes to `users.token_balance`, `token_transactions` and `referrals`. If you drop `token_transactions` or `token_balance` first, **every UPDATE on `users` will fail**, including the milestone writes in `addItem`, `addTrip` and `updateActivities`. That would break adding gear and trips.
2. **Onboarding needs "Chat with Carlo" removed.** It is one of 4 required steps (`has_used_carlo_chat`). Without the change, new users can never finish onboarding. `Dashboard.jsx` also hides the dashboard overview until all 4 steps are done.
3. **The referral system runs entirely on tokens, and it was not on your list.** Rewards are tokens, and a referral only activates on the referee's first Carlo chat, which happens inside the trigger. Once chat and tokens are gone, referrals do nothing. **Decision needed:** remove referrals, or keep them with some other reward.
4. **A legacy subscription is still on record.** One user has `stripe_subscription_id` set and `subscription_plan <> 'explorer'`. No code handles subscriptions any more. **Check Stripe for an active recurring subscription before you shut off the webhook.**
5. **One purchase, with an untracked balance.** There is 1 `purchase` transaction (500 tokens, 1 Stripe payment ID). That user's balance is 986. 493 of those tokens have no matching ledger row, probably a manual balance edit or the reverted 200-token signup grant. See section G.
6. **The DB RPCs are dead code.** The DB functions `add_tokens`, `deduct_tokens`, `has_sufficient_tokens` and `get_token_balance` are **never called by the app**. The app reimplements them in JS (`tokenActions.js`) and the Stripe webhook. As a result, `users.total_tokens_purchased`, `total_tokens_used` and `total_tokens_earned` are **0 for every user** and can't be trusted. The refund query uses `token_transactions` instead.
7. **No prompt files exist.** The Carlo system prompt is built inline in `sendMessage.js`, and the smart-fill prompts are inline in `extractFromUrl.js`.
8. **No "Compare Gear" template exists.** The templates in code are `upgrade_gear` and `trip_planning`.
9. **Pre-existing bug, unrelated to this change:** nothing ever sets `users.onboarding_completed = true`. It has no trigger, no code path and is not a generated column, and 0 of 13 users have it. So the "Onboarding complete" admin emails in `addItem`, `addTrip`, `updateActivities` and `sendMessage` never send. Fix this while you are rewriting the onboarding logic, or drop the column and the email.
10. **Smart-fill becomes free and has no limit.** Without the token gate, any signed-in user can call Perplexity (`sonar-pro`) and Claude as often as they like. Consider a simple per-user rate limit, which is not required for it to work (see C.4).

---

## A. Files to delete entirely

### A.1 AI chat (Carlo advisor)

| File | Notes |
|---|---|
| `src/app/(protected-pages)/conversations/page.jsx` | Chat page. Also handles `?tokens=success` from Stripe. |
| `src/app/(protected-pages)/conversations/_components/ChatInterface.jsx` | |
| `src/app/(protected-pages)/conversations/_components/ConversationList.jsx` | |
| `src/app/(protected-pages)/conversations/_components/ContextFooter.jsx` | Gear/trip/activity context picker for chat |
| `src/app/(protected-pages)/conversations/_components/ItemPickerModal.jsx` | Used only by ContextFooter |
| `src/app/(protected-pages)/conversations/_components/TripPickerModal.jsx` | Used only by ContextFooter |
| `src/app/(protected-pages)/conversations/_components/ActivityPickerModal.jsx` | Used only by ContextFooter |
| `src/app/(protected-pages)/conversations/_components/MessageFeedback.jsx` | |
| `src/app/(protected-pages)/conversations/_components/FeedbackIssueSelector.jsx` | |
| `src/app/(protected-pages)/chat/page.jsx` | Leftover template demo chat page, still reachable at `/chat` |
| `src/server/actions/carlo/sendMessage.js` | Calls Claude, builds the **inline system prompt**, deducts tokens, sets `has_used_carlo_chat` |
| `src/server/actions/carlo/createConversation.js` | |
| `src/server/actions/carlo/getConversation.js` | |
| `src/server/actions/carlo/renameConversation.js` | |
| `src/server/actions/carlo/deleteConversation.js` | |
| `src/server/actions/carlo/submitFeedback.js` | `message_feedback` table |
| `src/assets/svg/StartConverstation.jsx` | Chat illustration. Already unused. Optional. |
| `src/app/(protected-pages)/home/_components/QuickActions.jsx` | Has a "Chat with Carlo" link. **Already unused** (nothing imports it). Delete or leave. |
| `src/server/actions/profile/updateAiContext.js` | **Decision:** `users.ai_context` is only read by `sendMessage`. Delete if you drop the "Anything else Carlo should know?" profile field (see B). |

### A.2 AI templates

| File | Notes |
|---|---|
| `src/app/(protected-pages)/conversations/_components/UpgradeGearModal.jsx` | `upgrade_gear` template |
| `src/app/(protected-pages)/conversations/_components/TripPlanningModal.jsx` | `trip_planning` template |
| `src/app/(protected-pages)/conversations/_components/TemplateSelector.jsx` | Already unused (nothing imports it) |
| `src/server/actions/carlo/getTemplateData.js` | Used only by the two template modals |

After deleting A.1 and A.2, the whole `src/app/(protected-pages)/conversations/` and `src/server/actions/carlo/` directories are gone.

### A.3 Tokens

| File | Notes |
|---|---|
| `src/server/actions/tokens/tokenActions.js` | `getUserTokenBalance`, `hasSufficientTokens`, `deductTokens`, `calculateTokensFromCost` |
| `src/server/actions/tokens/getCarloEngagement.js` | Already dead: nothing imports it, and it selects `token_transactions.api_cost_cents`, which doesn't exist |
| `src/server/actions/dashboard/getTokenUsageChart.js` | |
| `src/app/(protected-pages)/home/_components/TokenUsageChart.jsx` | |
| `src/app/(protected-pages)/conversations/_components/TokenSuccessRefresh.jsx` | Post-checkout balance refresh |
| `src/components/ui/TokenBalance.jsx` | Header balance pill and "Buy Tokens" dropdown, calls `createCheckoutSession` |
| `src/lib/contexts/TokenBalanceContext.jsx` | `TokenBalanceProvider` and the `useTokenBalance` used by 7 files |
| `src/lib/hooks/useTokenBalance.js` | Older standalone hook. Already unused. |
| `src/components/providers/TokenBalanceProviderWrapper.jsx` | |
| `src/lib/tokenPackages.js` | Starter/Plus/Pro packs ($5/$10/$20) |
| `src/app/(protected-pages)/support/page.jsx` | **All 9 FAQ entries are about tokens.** Delete, or rewrite as a general help page. |

### A.4 Stripe / subscriptions

| File | Notes |
|---|---|
| `src/app/api/webhooks/stripe/route.js` | `checkout.session.completed` credits tokens, writes a `purchase` transaction, emails the admin |
| `src/server/actions/stripe/createCheckoutSession.js` | Creates the Stripe customer and the one-time checkout (inline `price_data`, no price IDs) |
| `src/lib/stripe.js` | |

No `explorer`/`trailblazer` or subscription code remains in the app. Those exist only as DB columns and constraints (section D).

### A.5 Referrals (only if you decide to remove them; see 0.3)

`src/server/actions/referrals/{createReferral,getReferralCode,getReferrals}.js`, `src/app/(protected-pages)/profile/_components/ReferralStatus.jsx`, `src/app/(protected-pages)/home/_components/ReferralActivate.jsx`, `src/app/(auth-pages)/sign-up/[[...sign-up]]/_components/ReferralCapture.jsx`

---

## B. Files to modify

### Navigation / header / layout

| File | Change |
|---|---|
| `src/configs/navigation.config/index.js` | Remove the `conversations` ("Ask Carlo") nav item (lines ~73–82). |
| `src/configs/routes.config/routes.config.js` | Remove the `/conversations` route entry. Remove `/support` too if you delete that page. |
| `src/configs/navigation-icon.config.jsx` | Remove the `carlo: <PiSparkle/>` icon if nothing else uses it. |
| `src/components/layouts/PostLoginLayout/components/CollapsibleSide.jsx` | Remove the `TokenBalance` import and `<TokenBalance />` from the header. |
| `src/components/layouts/PostLoginLayout/components/TopBarClassic.jsx` | Same: remove `TokenBalance`. |
| `src/app/(protected-pages)/layout.jsx` | Remove the `TokenBalanceProviderWrapper` wrapper. |
| `src/components/template/UserProfileDropdown.jsx` | Remove the `/support` menu entry, or point it somewhere else, if the support page is deleted. |
| `src/components/template/SideNavOnboardingProgress.jsx` | Drop `status.hasUsedCarlo` from `steps` (4 → 3). |

### Profile / settings

There is **no purchase or subscription UI on the profile page**. Token purchase lives only in the header `TokenBalance` dropdown, which is deleted in A.3.

| File | Change |
|---|---|
| `src/app/(protected-pages)/profile/_components/ProfileForm.jsx` | Remove the `useTokenBalance`/`refresh` calls and the "+N tokens earned" toast. **Decision:** remove the "Anything else Carlo should know?" (`ai_context`) field and the `updateAiContext` call, and the per-activity "Tell Carlo more about your style" notes (`user_activities.notes`). Both exist only to feed chat. Reword "Carlo uses this to personalize recommendations." |
| `src/server/actions/profile/updateActivities.js` | Remove the `tokensAwarded` logic and the return field, and remove `revalidatePath('/conversations')`. Drop the `notes` write if you remove that field. |
| `src/server/actions/profile/getProfile.js` | Drop `aiContext` (and activity `notes`) if those fields are removed. |
| `src/app/(protected-pages)/profile/_components/ReferralStatus.jsx` | Delete, or rewrite the copy ("Earn 75 tokens…"), depending on the referral decision. |

### Smart-fill (details in C)

| File | Change |
|---|---|
| `src/server/actions/items/extractFromUrl.js` | Remove the token import, the `hasSufficientTokens` gate, and the cost calculation plus `deductTokens`. Return `{ success, data }` only. |
| `src/app/(protected-pages)/gear/_components/AddGearModal.jsx` | Remove `useTokenBalance`, `updateBalance(result.newBalance)`, `refresh()`, and the "+N tokens earned" toast. |
| `src/app/(protected-pages)/food/_components/AddFoodModal.jsx` | Same as AddGearModal. |

### Other token-award consumers

| File | Change |
|---|---|
| `src/server/actions/items/addItem.js` | Remove `tokensAwarded` (lines ~100–109, 149). Keep the milestone flag update. |
| `src/server/actions/trips/addTrip.js` | Remove `tokensAwarded` (lines ~64–73, 112). Keep the milestone flag update. |
| `src/app/(protected-pages)/trips/_components/AddTripModal.jsx` | Remove `useTokenBalance`/`refresh` and the "+N tokens earned" toast. |

### Home / onboarding / dashboard

| File | Change |
|---|---|
| `src/app/(protected-pages)/home/_components/Dashboard.jsx` | Drop `hasUsedCarlo` from `isOnboardingComplete`, and remove `<TokenUsageChart />`. |
| `src/app/(protected-pages)/home/_components/OnboardingChecklist.jsx` | Remove the "Chat with Carlo" step and all the `reward` / "+N tokens" badges. |
| `src/app/(protected-pages)/home/_components/DashboardOverview.jsx` | Remove the "Carlo conversations" stat tile. |
| `src/server/actions/dashboard/getDashboardStats.js` | Remove the `conversations` count query and `totalConversations`. |
| `src/server/actions/dashboard/getOnboardingStatus.js` | Remove `has_used_carlo_chat` and `hasUsedCarlo`. |
| `src/app/(protected-pages)/home/page.jsx` | Remove `has_used_carlo_chat` from the select and `hasUsedCarlo`. Remove `<ReferralActivate/>` if referrals go. |

### Clerk webhook

| File | Change |
|---|---|
| `src/app/api/webhooks/clerk/route.js` | **No token or subscription provisioning in it** (confirmed). It only inserts the user and sends emails. Change the welcome email copy only: remove step 4 "Start a conversation with **Carlo** for personalized advice" and "so Carlo knows your adventure preferences". Reconsider "make sure Carlo is giving you great advice". Do this in both the HTML and text versions. |

### Middleware / config

| File | Change |
|---|---|
| `src/middleware.js` | **No change required.** `'/api/webhooks(.*)'` stays public for the Clerk webhook, and CORS is unaffected. |
| `next.config.mjs` | Remove the Stripe CSP origins: `script-src https://js.stripe.com`, `connect-src https://api.stripe.com`, `frame-src https://js.stripe.com https://hooks.stripe.com`, `form-action https://checkout.stripe.com`. Keep Cloudflare and vercel.live in `frame-src`. |
| `src/lib/ai/models.js` | Remove `CHAT_MODEL`; keep `EXTRACTION_MODEL`. |
| `src/lib/ai/errors.js` | **Keep** (smart-fill uses it). |
| `src/app/(auth-pages)/sign-up/[[...sign-up]]/page.jsx` | Remove or reword the referral banner "Chat with our AI assistant and you'll both earn free tokens". |
| `.env.local.example` | Remove `ANTHROPIC_CHAT_MODEL`. Leave the rest (Stripe vars were never in the example). |
| `CLAUDE.md` / `claude.md` | Remove the chat/conversations schema, "Carlo AI assistant" priorities, and the `conversations`/`conversation_messages` table docs. |

### Marketing repo (`askcarlo-marketing`)

| File | Change |
|---|---|
| `src/app/layout.js` | The title "Your AI Trail Guide" and the description "AI-powered backpacking guide… personalized gear recommendations, trip planning advice" describe chat. Rewrite them. |
| `src/app/page.js` | Remove or replace the "Ask Carlo" feature card (~line 165) and the whole "AI-Powered Assistant" section (~lines 200–250: "personalized backcountry advisor", "remembers all your conversations", `PiChatCircle`). |
| `src/app/terms-and-conditions/page.js` | Remove **§5 "Token System and Pricing"** (token usage, free tokens, purchases, refund policy, markup). Rewrite §2/§3 service description (~lines 72–90: "AI-powered advice") and the §10B "AI Limitations" wording to cover AI-assisted product lookup only. Renumber the sections. |
| `src/app/privacy-policy/page.js` | Remove Stripe as a processor (lines ~105, 136, 144, 209) and **§12 Payments** (~194–199). Re-scope Anthropic from "AI-based outdoor advisory services" to smart-fill extraction (~137, 210). Revisit the §"AI technologies" section (~250–269). Keep Perplexity. |

**Not changed, but note:** Stripe's dashboard still has a webhook endpoint pointing at `/api/webhooks/stripe`. Disable it after deploy, or it will retry against a 404.

---

## C. Smart-fill dependency map

### C.1 Call graph today

```
AddGearModal.jsx / AddFoodModal.jsx
  └─ extractFromUrl(url)                       src/server/actions/items/extractFromUrl.js
       ├─ auth()                                (keep)
       ├─ hasSufficientTokens()  ◀── TOKEN      tokenActions.js → users.token_balance
       │     └─ returns { error: 'insufficient_tokens' } if balance ≤ 0
       ├─ fetchFromPerplexity()                 (keep) PERPLEXITY_API_KEY, model sonar-pro
       ├─ extractWithClaude()                   (keep) ANTHROPIC_API_KEY, EXTRACTION_MODEL,
       │                                               reportAnthropicError
       ├─ calculateTokensFromCost() ◀── TOKEN   tokenActions.js (pure math)
       ├─ deductTokens(..., 'smart_fill') ◀── TOKEN
       │     ├─ UPDATE users.token_balance
       │     └─ INSERT token_transactions (type 'smart_fill', input/output_tokens)
       └─ returns { success, data, tokensUsed, newBalance } ◀── TOKEN fields
  └─ modal: updateBalance(result.newBalance) ◀── TOKEN (TokenBalanceContext)
```

### C.2 Every token touchpoint

| # | Location | What it does |
|---|---|---|
| 1 | `extractFromUrl.js:4` | `import { hasSufficientTokens, deductTokens, calculateTokensFromCost } from '../tokens/tokenActions'` |
| 2 | `extractFromUrl.js` ("Check token balance" block, ~line 237) | Gate: returns `insufficient_tokens` when balance ≤ 0 |
| 3 | `extractFromUrl.js` ("Calculate and deduct tokens" block, ~lines 283–305) | Cost math and `deductTokens(...)` |
| 4 | `extractFromUrl.js` return (~line 313) | `tokensUsed`, `newBalance` fields |
| 5 | `extractWithClaude()` | Returns `usage: message.usage`, which is only needed for billing |
| 6 | `AddGearModal.jsx:15, 45, 155–157` | `useTokenBalance` import, hook, `updateBalance(result.newBalance)` |
| 7 | `AddFoodModal.jsx:14, 37, 148–150` | Same |
| 8 | DB: `token_transactions.valid_transaction_type` includes `'smart_fill'` | Goes away with the table |

### C.3 Exact changes for smart-fill without tokens

1. `extractFromUrl.js`
   - Delete the `tokenActions` import (#1).
   - Delete the "Check token balance" block (#2).
   - Delete the "Calculate and deduct tokens" block (#3).
   - Return `{ success: true, data: extractedData }` (#4).
   - Optional: in `extractWithClaude`, return `data` only. Keep logging `message.usage` in dev if you want cost visibility (#5).
   - Keep the auth check, URL validation, both API-key checks, both stages, `reportAnthropicError`, and the error handling unchanged.
2. `AddGearModal.jsx` and `AddFoodModal.jsx`: remove the `useTokenBalance` import and hook, and the `if (typeof result.newBalance === 'number') updateBalance(...)` block. The rest of the result handling (`result.error`, `result.data`, confidence warnings, category matching) is unchanged.
3. Keep these unchanged: `src/lib/ai/models.js` (`EXTRACTION_MODEL`), `src/lib/ai/errors.js`, `@anthropic-ai/sdk`, `ANTHROPIC_API_KEY`, `ANTHROPIC_EXTRACTION_MODEL` (optional override), `PERPLEXITY_API_KEY`.
4. **Ordering:** make these edits in the **same deploy** that deletes `tokenActions.js` and `TokenBalanceContext.jsx`. Otherwise the import breaks the build.
5. **Recommended, not required:** add a cheap abuse guard now that smart-fill is free. For example, N calls per user per hour, enforced with a small counter table or the Vercel KV/Upstash rate limiter. Each call costs Perplexity `sonar-pro` plus one Haiku call.

### C.4 Test checklist after the change
- A user with `token_balance = 0`, or the column dropped, can smart-fill from both Add Gear and Add Food.
- Without `PERPLEXITY_API_KEY` or `ANTHROPIC_API_KEY` you get the friendly "not configured" error.
- An Anthropic API failure surfaces "Product lookup is temporarily unavailable…" and still reports to Sentry.

---

## D. Database objects (live production schema)

### D.1 Tables

| Object | Exists? | Rows | Notes |
|---|---|---|---|
| `conversations` | ✅ | 24 | FK → `users` (cascade) |
| `messages` | ❌ **No such table** | — | The real name is **`conversation_messages`** |
| `conversation_messages` | ✅ | 48 | FK → `conversations` (cascade) |
| `token_transactions` | ✅ | 30 | FK → `users` (cascade), `conversations` (set null), `items` (set null) |
| `token_products` | ❌ does not exist | — | Packages are hard-coded in `src/lib/tokenPackages.js` |
| `subscription_plans` | ❌ does not exist | — | Plans exist only as a CHECK constraint on `users` |
| `token_grants` | ❌ does not exist | — | Grants are `token_transactions.transaction_type = 'grant'` |
| **`message_feedback`** | ✅ *(missed)* | — | Chat thumbs-up/down. FK → `conversations`, `users`. Migration 004. |
| **`referrals`** | ✅ *(missed)* | 0 | Token-reward referral program. Migration 006. See 0.3. |
| **`user_token_summary`** (VIEW) | ✅ *(missed)* | — | Over `users` token columns and `token_transactions`. **Drop before** the columns/table. |

**Drop order:** `message_feedback` → `token_transactions` → `conversation_messages` → `conversations`. `token_transactions` and `message_feedback` FK into `conversations`; `CASCADE` also works.

### D.2 Columns on `users`

| Column | Exists? | Notes |
|---|---|---|
| `token_balance` | ✅ | int, default 0. CHECK `token_balance_non_negative`, index `idx_users_token_balance` |
| `total_tokens_purchased` | ✅ | **0 for all users.** Never maintained by the app. |
| `total_tokens_used` | ✅ | **0 for all users** |
| `total_tokens_earned` | ✅ | **0 for all users** |
| `last_token_purchase_at` | ✅ | |
| `token_balance_updated_at` | ✅ | |
| `subscription_tier` | ❌ **does not exist** | The real column is **`subscription_plan`** (default `'explorer'`, CHECK `users_subscription_plan_check` ∈ {explorer, trailblazer}) |
| `subscription_status` | ✅ | default `'active'`, CHECK `users_subscription_status_check` ∈ {active, trialing, canceled, past_due} |
| `stripe_customer_id` | ✅ | index `idx_users_stripe_customer_id`. 2 users have one. |
| `stripe_subscription_id` | ✅ | **1 user has one.** Check Stripe (0.4). |
| **`subscription_plan`** | ✅ *(missed, see above)* | 1 user is not `explorer` |
| **`trial_ends_at`** | ✅ *(missed)* | Legacy subscription |
| **`subscription_ends_at`** | ✅ *(missed)* | Legacy subscription |
| **`monthly_carlo_conversations`** | ✅ *(missed)* | Legacy chat quota. 1 user > 0. |
| **`carlo_conversation_reset_at`** | ✅ *(missed)* | Legacy chat quota |
| **`ai_context`** | ✅ *(missed)* | Chat-only profile context. **Decision** (see B / Profile). |
| **`has_used_carlo_chat`** / **`first_carlo_chat_at`** | ✅ *(missed)* | Onboarding milestone for chat. The trigger awards 50 tokens. |
| **`referral_code`** | ✅ *(missed)* | UNIQUE `users_referral_code_key`. Drop only if referrals go. |
| `onboarding_completed` | ✅ | **Never set by anything** (0.9). |

Related column outside `users`: **`user_activities.notes`**, the chat-only per-activity notes. This is a decision item.

### D.3 Columns on conversations / messages / transactions
- `conversations`: `id, user_id, title, template, created_at, updated_at, tokens_used, estimated_cost`. Index `idx_conversations_tokens`, `idx_conversations_user_id`.
- `conversation_messages`: `id, conversation_id, role, content, created_at, tokens_charged, input_tokens, output_tokens, api_cost`. Index `idx_messages_tokens`, `idx_conversation_messages_conversation_id`.
- `token_transactions`: `id, user_id, amount, balance_after, transaction_type, description, metadata, stripe_payment_id, conversation_id, message_id, item_id, created_at, input_tokens, output_tokens`. CHECK `valid_transaction_type` ∈ {grant, purchase, usage_chat, smart_fill}. Indexes `idx_token_transactions_stripe`, `_type`, `_user_created`.
  - **Current contents:** grant 23 rows / +650, purchase 1 / +500 (1 stripe id), usage_chat 4 / −14, smart_fill 2 / −5.

### D.4 Functions and triggers

| Object | Exists? | Called by app? | Notes |
|---|---|---|---|
| `deduct_tokens(p_user_id text, p_amount int, p_description text, p_transaction_type text, p_metadata jsonb, p_conversation_id uuid, p_message_id uuid, p_item_id uuid)` | ✅ | ❌ never | Also broken: it allows type `'usage_smartfill'`, but the CHECK constraint only allows `'smart_fill'` |
| `add_tokens(p_user_id text, p_amount int, p_description text, p_transaction_type text, p_stripe_payment_id text, p_metadata jsonb)` | ✅ | ❌ never | |
| `has_sufficient_tokens(p_user_id text, p_required_tokens int)` | ✅ | ❌ never | |
| **`get_token_balance(p_user_id text)`** | ✅ *(missed)* | ❌ never | |
| **`award_onboarding_tokens()`** | ✅ *(missed)* | via trigger | Token grants and referral activation |
| **Trigger `onboarding_token_rewards`** on `users` (BEFORE UPDATE) | ✅ *(missed)* | fires on every users UPDATE | **Must be dropped FIRST** (0.1) |

All are `SECURITY DEFINER`. No `pg_cron` or `pg_net` extensions are installed, so no scheduled jobs touch tokens.

### D.5 RLS policies
- `conversations`: view / insert / update / delete own (4)
- `conversation_messages`: view / insert / update / delete own (4)
- `message_feedback`: view / insert / update / delete own (4)
- `token_transactions`: "Service role can manage token transactions" (ALL), "Users can view own token transactions" (SELECT)
- `referrals`: "Users can view their own referrals" (SELECT)
- `users` policies are generic (own profile CRUD) and need no change. Dropping columns doesn't affect them.

Dropping a table drops its policies.

### D.6 Suggested teardown order (for the later migration, not run now)

1. Deploy the code changes. The app no longer reads or writes any of this.
2. `DROP TRIGGER onboarding_token_rewards ON users; DROP FUNCTION award_onboarding_tokens();`
3. `DROP VIEW user_token_summary;`
4. `DROP FUNCTION deduct_tokens(...), add_tokens(...), has_sufficient_tokens(...), get_token_balance(...);`
5. Export `token_transactions` (refund and accounting record), then drop `message_feedback`, `token_transactions`, `conversation_messages`, `conversations`.
6. `ALTER TABLE users DROP CONSTRAINT token_balance_non_negative, users_subscription_plan_check, users_subscription_status_check;` then drop the columns in D.2 (indexes go with them).
7. Referrals and `ai_context`/`notes`/`has_used_carlo_chat`: only per your decisions.
8. Add the migration file to `supabase/migrations/` and back-fill a baseline (`supabase db pull`), since the base schema isn't versioned today.

---

## E. Environment variables

Variables found in `.env.local`, cross-checked against `process.env.*` usage in code. **Vercel was not checked**; compare against Vercel's env settings.

### Become unused (remove)

| Variable | Used by today |
|---|---|
| `STRIPE_SECRET_KEY` | `src/lib/stripe.js` |
| `STRIPE_WEBHOOK_SECRET` | `api/webhooks/stripe/route.js` |
| `STRIPE_PUBLISHABLE_KEY` | **Already unused.** No code reads it. |
| `STRIPE_TOKEN_PACK_PRICE_ID` | **Already unused.** Checkout uses inline `price_data`. |
| `NEXT_PUBLIC_APP_URL` | Only `createCheckoutSession.js` (success/cancel URLs) |
| `ANTHROPIC_CHAT_MODEL` | Only `CHAT_MODEL` in `lib/ai/models.js` |

### Still needed

| Variable | Why |
|---|---|
| `ANTHROPIC_API_KEY` | Smart-fill stage 2 |
| `ANTHROPIC_EXTRACTION_MODEL` | Optional override for smart-fill model |
| `PERPLEXITY_API_KEY` | Smart-fill stage 1 |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET` | Auth and user sync |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | DB |
| `RESEND_API_KEY` | Welcome, signup and onboarding emails (the purchase email goes away) |
| `NEXT_PUBLIC_SENTRY_DSN` | Error monitoring |

---

## F. npm packages

| Package | Status after change |
|---|---|
| `stripe` | **Remove.** Only `src/lib/stripe.js`. |
| `@stripe/stripe-js` | **Remove.** Already unused (no imports). |
| `react-markdown`, `marked` | Already unused (no imports anywhere, chat included). Safe to remove. |
| `@anthropic-ai/sdk` | **Keep** (smart-fill, `lib/ai/errors.js`) |
| `svix` | **Keep** (Clerk webhook) |
| `resend` | **Keep** |

No other dependency is used only by chat or tokens. `react-syntax-highlighter`, `@tiptap/*`, `framer-motion` and others are template components.

---

## G. Refund query: users holding purchased tokens (read-only)

Paste into the Supabase SQL editor. It is SELECT-only.

```sql
-- Users with a positive balance who have ever PURCHASED tokens.
-- Totals come from token_transactions (the ledger). users.total_tokens_* are not
-- maintained by the app (all 0) and are ignored.
--
-- Usage can't be attributed to a specific purchase vs. grant, so two bounds are given:
--   unspent_purchased_max: assume usage consumed free/granted tokens first
--   unspent_purchased_min: assume usage consumed purchased tokens first
-- ledger_drift = balance − (purchased + granted − used). Non-zero means the balance
-- was changed without a ledger row (manual edit, legacy grant, or deductTokens'
-- clamp-at-zero). Investigate before refunding.
WITH ledger AS (
    SELECT
        t.user_id,
        COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'purchase'), 0)  AS purchased_total,
        COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'grant'), 0)     AS granted_total,
        COALESCE(-SUM(t.amount) FILTER (WHERE t.amount < 0), 0)                    AS used_total,
        COUNT(*) FILTER (WHERE t.transaction_type = 'purchase')                    AS purchase_count,
        MIN(t.created_at) FILTER (WHERE t.transaction_type = 'purchase')           AS first_purchase_at,
        MAX(t.created_at) FILTER (WHERE t.transaction_type = 'purchase')           AS last_purchase_at,
        ARRAY_AGG(DISTINCT t.stripe_payment_id)
            FILTER (WHERE t.stripe_payment_id IS NOT NULL)                         AS stripe_payment_ids,
        STRING_AGG(t.description, ' | ' ORDER BY t.created_at)
            FILTER (WHERE t.transaction_type = 'purchase')                         AS purchase_descriptions
    FROM token_transactions t
    GROUP BY t.user_id
)
SELECT
    u.id                                   AS user_id,
    u.email,
    u.first_name,
    u.last_name,
    u.stripe_customer_id,
    l.purchase_count,
    l.purchased_total,
    l.granted_total,
    l.used_total,
    u.token_balance                        AS current_balance,
    LEAST(u.token_balance, l.purchased_total)                              AS unspent_purchased_max,
    LEAST(u.token_balance, GREATEST(0, l.purchased_total - l.used_total))  AS unspent_purchased_min,
    u.token_balance - (l.purchased_total + l.granted_total - l.used_total) AS ledger_drift,
    l.first_purchase_at,
    l.last_purchase_at,
    l.stripe_payment_ids,
    l.purchase_descriptions
FROM users u
JOIN ledger l ON l.user_id = u.id
WHERE l.purchased_total > 0
  AND u.token_balance > 0
ORDER BY unspent_purchased_max DESC, l.last_purchase_at DESC;
```

**Validated against production** (aggregate-only run, no personal data pulled):

| Users | Purchased | Granted | Used | Balance | Unspent purchased (min–max) | Ledger drift |
|---|---|---|---|---|---|---|
| 1 | 500 | 0 | 7 | 986 | 493–500 | **+493** |

What the result means:
- The one purchaser bought one pack of 500 tokens (the $5 Starter pack, if the package prices haven't changed; confirm `amount_total` in Stripe using the payment ID). They have used 7 tokens. A refund of the unspent portion is about 493–500 of 500 tokens, or nearly the full $5.
- Their balance has **493 tokens with no ledger entry**, and they are the only user with drift. These look like a manual credit, not a purchase, so they shouldn't count toward a refund.
- `stripe_payment_id` holds the PaymentIntent ID (`pi_…`), or the Checkout Session ID if no PaymentIntent was present. Look either up in the Stripe dashboard to issue the refund.
- **Separately**, check the 1 user with `stripe_subscription_id` (legacy `trailblazer`-era subscription). Run this read-only query:
  `SELECT id, email, subscription_plan, subscription_status, stripe_subscription_id, subscription_ends_at FROM users WHERE stripe_subscription_id IS NOT NULL;`
  Then confirm in Stripe that the subscription is cancelled.

---

## Decisions needed before implementation

1. **Referrals:** remove the whole system (A.5, `referrals` table, `referral_code`), or keep it with a non-token reward?
2. **Profile "Carlo context" fields** (`ai_context`, `user_activities.notes`): remove them, or keep them for a future feature?
3. **Support page:** delete it, or rewrite it as general help?
4. **Onboarding:** go to 3 steps (profile, gear, trip), and fix the pre-existing bug where `onboarding_completed` is never set?
5. **`token_transactions` archive:** export to CSV before dropping (recommended for accounting)?
6. **Smart-fill rate limit:** add one now or later?
