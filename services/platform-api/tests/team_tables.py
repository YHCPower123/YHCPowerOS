"""The team tables for the small databases of the payment tests, which have only some of the migrations."""
from pathlib import Path

MIGRATIONS = Path(__file__).parents[3] / "database/postgres/migrations"


def team_tables() -> bytes:
    text = (MIGRATIONS / "000196_team_shared.up.sql").read_text(encoding="utf-8")
    held = text[text.index("CREATE VIEW public.product_held_edition"):text.index("CREATE FUNCTION public.cloud_project_terms_of")]
    wallet = text[text.index("CREATE TABLE public.team_wallet ("):text.index("-- The team's own articles.")]
    return ("CREATE TABLE IF NOT EXISTS public.platform_project(project_id uuid PRIMARY KEY, owner_user_id uuid, updated_at timestamptz);\n"
            + (MIGRATIONS / "000190_teams.up.sql").read_text(encoding="utf-8") + "BEGIN;\n" + held + wallet
            + "GRANT SELECT,INSERT,UPDATE ON public.team_wallet,public.team_ledger,public.team_points_waiting,public.team_wallet_hold,public.team_member TO yhcpower_runtime;\n"
              "ALTER TABLE public.team_wallet OWNER TO yhcpower_app;\nCOMMIT;\n").encode()
