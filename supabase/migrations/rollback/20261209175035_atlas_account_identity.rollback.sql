-- Remove an unused installation only. Used links/worlds/receipts must survive.
-- After first use, disable allowlist.enabled and preserve the records instead.
BEGIN;
LOCK TABLE atlas_account.allowlist, atlas_account.links, atlas_account.sessions,
  atlas_account.worlds, atlas_account.receipts IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM atlas_account.links)
    OR EXISTS (SELECT 1 FROM atlas_account.receipts)
    OR EXISTS (SELECT 1 FROM atlas_account.worlds)
    OR EXISTS (SELECT 1 FROM atlas_account.sessions) THEN
    RAISE EXCEPTION 'Account records exist. Disable account access and preserve this schema.';
  END IF;
END $$;
DROP SCHEMA atlas_account CASCADE;
COMMIT;
