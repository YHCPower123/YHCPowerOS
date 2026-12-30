"""The shared way a country-owned plugin is kept: one draft, a completeness check, publish, stop, remove, history.

Financial rules, optimisation and load/bill recognition used to carry three copies of the same store, service and
routes. They now only say what is theirs (a `Pack`): names, addresses, the shape of their content and what must be
filled in before publishing. Addresses and answers are unchanged.
"""
from dataclasses import dataclass, field
from typing import Callable


@dataclass(frozen=True)
class Pack:
    prefix: str                     # start of every error code, e.g. FINANCIAL_CAPABILITY
    category: str
    key: str
    error_type: type                # the plugin's own error class: (code, status=409, missing=None)
    write_function: str             # database function that applies save, publish, stop and remove
    admin_path: str
    read_path: str
    normalize_configuration: Callable
    publication_missing_fields: Callable
    content_sha256: Callable
    initial_template: Callable
    projects: tuple = ()
    by_project: bool = False        # reads name a project type

    def error(self, code, status=409, missing=None):
        return self.error_type(f'{self.prefix}_{code}', status, missing)


def pack_from(models, *, prefix, write_function, admin_path, read_path, error_type, by_project=False) -> Pack:
    return Pack(prefix=prefix, category=models.CATEGORY, key=models.KEY, error_type=error_type, write_function=write_function,
                admin_path=admin_path, read_path=read_path, normalize_configuration=models.normalize_configuration,
                publication_missing_fields=models.publication_missing_fields, content_sha256=models.content_sha256,
                initial_template=models.initial_template, projects=tuple(models.PROJECTS), by_project=by_project)
