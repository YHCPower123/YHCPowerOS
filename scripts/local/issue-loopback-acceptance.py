"""Run offline issuance on the authorized user's computer; never print secrets."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'services/platform-api/src'))
from yhcpower_platform.acceptance.issuer import main

if __name__ == '__main__': main()
