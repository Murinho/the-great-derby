-- Run as migration owner after migrations. Provision derby_runtime LOGIN separately
-- with a provider-managed secret. Never grant membership of the migration owner.
GRANT USAGE ON SCHEMA public TO derby_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO derby_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO derby_runtime;
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON wallet_transactions FROM derby_runtime;
-- No default privileges: review and reapply grants after each controlled migration.
