BEGIN;

CREATE TABLE personal_proposal_company (
 owner_key TEXT NOT NULL CHECK(length(owner_key)=36 AND lower(owner_key)=owner_key
  AND substr(owner_key,9,1)='-' AND substr(owner_key,14,1)='-'
  AND substr(owner_key,19,1)='-' AND substr(owner_key,24,1)='-'
  AND length(replace(owner_key,'-',''))=32 AND replace(owner_key,'-','') NOT GLOB '*[^0-9a-f]*'),
 country_code TEXT NOT NULL CHECK(country_code IN ('CN','VN')),
 company_id TEXT NOT NULL CHECK(length(company_id)=36 AND lower(company_id)=company_id
  AND substr(company_id,9,1)='-' AND substr(company_id,14,1)='-'
  AND substr(company_id,19,1)='-' AND substr(company_id,24,1)='-'
  AND length(replace(company_id,'-',''))=32 AND replace(company_id,'-','') NOT GLOB '*[^0-9a-f]*'),
 revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
 content_json TEXT NOT NULL CHECK(json_valid(content_json) AND json_type(content_json)='object'),
 PRIMARY KEY(owner_key,country_code,company_id)
);

INSERT INTO schema_migration(version) VALUES('000040_personal_proposal_company');
COMMIT;
