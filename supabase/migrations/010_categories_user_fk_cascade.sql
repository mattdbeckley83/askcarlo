-- Migration 010: delete a user's custom categories when the user is deleted
--
-- Every other table with a FK to users already cascades. categories.user_id
-- was NO ACTION, so deleting a user who had created categories failed
-- (and blocked the Clerk user.deleted webhook). Categories are per-user in
-- practice (all queries filter by user_id; no item references another user's
-- category), so cascading is safe. The user's items are deleted in the same
-- statement, so items.category_id (NO ACTION) is satisfied at statement end.

ALTER TABLE categories
    DROP CONSTRAINT categories_user_id_fkey,
    ADD CONSTRAINT categories_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
