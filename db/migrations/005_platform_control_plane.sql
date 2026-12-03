-- Platform ownership is independent of the original application's users.
-- Preserve existing memberships while allowing new companies without a legacy identity.
ALTER TABLE mk_memberships ALTER COLUMN legacy_user_id DROP NOT NULL;
