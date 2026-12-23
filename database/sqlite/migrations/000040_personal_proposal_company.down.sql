BEGIN;
CREATE TEMP TABLE personal_proposal_company_down_guard(value INTEGER);
CREATE TEMP TRIGGER personal_proposal_company_down_nonempty BEFORE INSERT ON personal_proposal_company_down_guard
WHEN EXISTS(SELECT 1 FROM personal_proposal_company)
BEGIN SELECT RAISE(ROLLBACK,'PERSONAL_PROPOSAL_COMPANY_NOT_EMPTY'); END;
INSERT INTO personal_proposal_company_down_guard VALUES(1);
DROP TRIGGER personal_proposal_company_down_nonempty;
DROP TABLE personal_proposal_company_down_guard;
DROP TABLE personal_proposal_company;
DELETE FROM schema_migration WHERE version='000040_personal_proposal_company';
COMMIT;
