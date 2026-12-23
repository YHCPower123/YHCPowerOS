-- Development rollback only. Never apply to a user database without a verified backup and separate approval.
PRAGMA foreign_keys = ON;
BEGIN;
DROP TABLE personal_price_copy;
DELETE FROM schema_migration WHERE version = '000005_personal_price_library';
COMMIT;
