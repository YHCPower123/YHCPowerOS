PRAGMA foreign_keys = ON;
BEGIN;

-- Technical state only. No default is invented when formal settings are absent.
CREATE TABLE catalog_update_state (
    context_key TEXT PRIMARY KEY NOT NULL CHECK(json_valid(context_key)),
    settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
    last_successful_check_ms INTEGER CHECK(last_successful_check_ms >= 0),
    changed_categories_json TEXT NOT NULL DEFAULT '[]'
      CHECK(json_valid(changed_categories_json) AND json_type(changed_categories_json)='array'),
    classified_head_json TEXT NOT NULL DEFAULT '{}'
      CHECK(json_valid(classified_head_json) AND json_type(classified_head_json)='object'),
    independent_heads_json TEXT NOT NULL DEFAULT '{}'
      CHECK(json_valid(independent_heads_json) AND json_type(independent_heads_json)='object'),
    applied_independent_heads_json TEXT NOT NULL DEFAULT '{}'
      CHECK(json_valid(applied_independent_heads_json) AND json_type(applied_independent_heads_json)='object')
);
-- Fixed-condition caches belong to the existing platform consumer, not a catalog writer.
CREATE TABLE platform_catalog_head (
    package_id TEXT PRIMARY KEY NOT NULL REFERENCES platform_catalog_package(package_id),
    heads_json TEXT NOT NULL CHECK(json_valid(heads_json) AND json_type(heads_json)='object')
);
CREATE TABLE catalog_query_cache (
    context_key TEXT NOT NULL CHECK(json_valid(context_key)),
    request_key TEXT NOT NULL CHECK(json_valid(request_key)),
    formal_revision INTEGER NOT NULL CHECK(formal_revision > 0),
    response_json TEXT NOT NULL CHECK(json_valid(response_json)),
    head_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(head_json) AND json_type(head_json)='object'),
    PRIMARY KEY(context_key,request_key)
);
CREATE TABLE platform_load_policy_cache (
    context_key TEXT NOT NULL CHECK(json_valid(context_key)),
    request_key TEXT NOT NULL CHECK(json_valid(request_key)),
    response_json TEXT NOT NULL CHECK(json_valid(response_json)),
    PRIMARY KEY(context_key,request_key)
);
-- Provenance of an explicitly copied personal asset. No catalog records or
-- invented manifests; retain authentic source scope after query-cache eviction.
CREATE TABLE personal_price_copy_source_scope (
    copy_id TEXT PRIMARY KEY NOT NULL REFERENCES personal_price_copy(copy_id) ON DELETE CASCADE,
    source_scope_json TEXT NOT NULL CHECK(json_valid(source_scope_json))
);
INSERT INTO schema_migration(version) VALUES('000020_catalog_update_state');
COMMIT;
