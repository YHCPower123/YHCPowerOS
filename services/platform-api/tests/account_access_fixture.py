"""Adds the access rule and the project terms to the small disposable database of the commerce tests."""
from test_product_commerce import MIGRATIONS

PARTS = """CREATE FUNCTION public.publication_touch(text[]) RETURNS void LANGUAGE sql AS 'SELECT NULL::void';
CREATE FUNCTION public.publication_touch_kind() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END';
CREATE TABLE public.publication_clock(kind text PRIMARY KEY);
CREATE FUNCTION public.admin_waiting_drafts() RETURNS TABLE(page text, waiting bigint) LANGUAGE sql AS 'SELECT NULL::text,0::bigint';
CREATE FUNCTION public.publication_status() RETURNS TABLE(kind text, published bigint, last_published timestamptz)
 LANGUAGE sql AS 'SELECT NULL::text,0::bigint,now()';"""


async def add_account_access(db):
    async def applied(version):
        return await db.fetchval("SELECT EXISTS(SELECT 1 FROM public.schema_migration WHERE version=$1)", version)
    for version in ("000135_temporary_project_relay", "000137_calculation_rules", "000147_account_access", "000149_temporary_project_purge",
                    "000150_cloud_project_packs", "000159_web_projects"):
        if await applied(version):
            continue
        if version.startswith("000147"):
            await db.execute(PARTS)
            await db.execute("CREATE TRIGGER publication_clock_rule AFTER INSERT ON public.calculation_rule_release "
                             "FOR EACH STATEMENT EXECUTE FUNCTION public.publication_touch_kind('CALCULATION_RULE')")
            # The replaced report functions read tables that this small database does not have.
            await db.execute("SET check_function_bodies=off")
        await db.execute((MIGRATIONS / f"{version}.up.sql").read_text(encoding="utf-8"))
        await db.execute("SET check_function_bodies=on")
