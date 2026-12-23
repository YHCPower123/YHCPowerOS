"""Keep pytest's per-run temporary files away from a shared Windows temp base."""

from pathlib import Path
import tempfile

import pytest


@pytest.hookimpl(tryfirst=True)
def pytest_configure(config: pytest.Config) -> None:
    if config.option.basetemp is not None:
        return
    owned_root = tempfile.TemporaryDirectory(prefix="yhcpower-api-pytest-")
    config.option.basetemp = str(Path(owned_root.name) / "run")
    config._yhcpower_owned_temp = owned_root


def pytest_unconfigure(config: pytest.Config) -> None:
    owned_root = getattr(config, "_yhcpower_owned_temp", None)
    if owned_root is None:
        return
    owned_path = Path(owned_root.name)
    if (owned_path.resolve().parent != Path(tempfile.gettempdir()).resolve()
            or not owned_path.name.startswith("yhcpower-api-pytest-")):
        raise RuntimeError("Refusing cleanup outside this pytest run's owned temp directory")
    owned_root.cleanup()
