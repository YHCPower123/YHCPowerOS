"""Offline issuance/revocation. The caller owns delivery; stdout never contains secrets."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import secrets
import stat
import tempfile
from datetime import timedelta
from uuid import UUID, uuid4

from ..catalog_access import PRODUCT_FEATURE_CODE
from .policy import MODE, PROFILES, COUNTRIES, FEATURES, OPERATIONS, stamp, utc_now


def digest(value: str) -> str:
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def _private_directory(path: Path) -> None:
    if os.name == 'nt':
        from .windows_acl import create_private_directory
        create_private_directory(path)
    else:
        path.mkdir(mode=0o700, parents=False, exist_ok=False)
        path.chmod(0o700)


def _write_new(path: Path, value: dict) -> None:
    if os.name == 'nt':
        from .windows_acl import open_private_file
        fd = open_private_file(path)
    else:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())


def issue_bundle(destination: Path, *, subject_name: str, synthetic: bool = False,
                 user_authorized: bool = False, subject_id: str | None = None, now=None,
                 include_product_catalog: bool = False, only_profile: str | None = None) -> dict:
    if not synthetic and not user_authorized:
        raise ValueError('Explicit user authorization required for real issuance')
    if only_profile not in (None, 'local-knowledge'):
        raise ValueError('Explicit isolated profile required')
    profile_names = ('local', 'staging') if only_profile is None else (only_profile,)
    if not subject_name.strip() or len(subject_name) > 120 or any(ord(c) < 32 for c in subject_name):
        raise ValueError('Explicit acceptance subject required')
    if synthetic and not subject_name.startswith('SYNTHETIC'):
        raise ValueError('Synthetic issuance must be labelled SYNTHETIC')
    now = (now or utc_now()).replace(microsecond=0)
    expires = now + timedelta(days=7)
    subject = {'userId': str(UUID(subject_id)) if subject_id else str(uuid4()), 'displayName': subject_name}
    destination = Path(destination)
    if not destination.parent.is_dir() or destination.parent.is_symlink():
        raise ValueError('Existing non-symlink parent directory required')
    _private_directory(destination)
    for env in profile_names:
        _private_directory(destination / env)
    delivery = {'mode': MODE, 'subject': subject, 'issuedAt': stamp(now), 'expiresAt': stamp(expires), 'credentials': []}
    for env in profile_names:
        profile = PROFILES[env]
        directory = destination / env
        registry = {'mode': MODE, 'environment': profile.environment, 'subject': subject,
            'issuanceKind': 'SYNTHETIC' if synthetic else 'USER_AUTHORIZED',
            'issuedAt': stamp(now), 'expiresAt': stamp(expires), 'credentials': []}
        features = list(FEATURES)
        if include_product_catalog and profile.environment == 'local':
            features.append(PRODUCT_FEATURE_CODE)
        for purpose in ('ADMIN', 'DESKTOP'):
            secret = secrets.token_urlsafe(32)
            record = {'credentialId': profile.credential_id(purpose), 'clientId': profile.client_id(purpose),
                'purpose': purpose, 'audience': profile.origin, 'enabled': True,
                'secretHash': digest(secret), 'countryCodes': list(COUNTRIES), 'featureCodes': features,
                'operations': list(OPERATIONS[purpose]), 'scope': {'scopeType': 'GLOBAL', 'ownerOemId': None}}
            registry['credentials'].append(record)
            delivery['credentials'].append({key: record[key] for key in ('credentialId', 'clientId', 'purpose', 'audience')} |
                {'environment': profile.environment, 'secret': secret})
        _write_new(directory / 'credential-registry.json', registry)
    _write_new(destination / 'issued-credentials.json', delivery)
    return {'subject': subject, 'issuedAt': stamp(now), 'expiresAt': stamp(expires), 'credentialCount': 2 * len(profile_names),
            'directory': str(destination.resolve())}


def local_registry_document(raw: bytes):
    """Validate a hash-only original profile at its issuance time, never authenticate.

    Expired documents can establish the exact grants for an authorized renewal;
    they cannot create a session or be used for a business request.
    """
    from .policy import parse_stamp
    from .service import AcceptanceAccess
    if not isinstance(raw, bytes) or len(raw) > 65536:
        raise ValueError('Bounded hash registry required')
    value = json.loads(raw)
    issued = parse_stamp(value['issuedAt'])
    # The runtime validator remains the sole schema/scope authority. Its file
    # checks run on the Linux volume; issuance validates only these source bytes.
    return AcceptanceAccess('local', Path('.'), clock=lambda: issued).validate_document(raw)


def renew_local_bundle(destination: Path, *, previous_registry: Path, user_authorized=False, now=None):
    """New secrets, original local subject/grants, original seven-day lifetime."""
    if not user_authorized:
        raise ValueError('Explicit local restoration authorization required')
    previous_registry = Path(previous_registry)
    if previous_registry.is_symlink() or not stat.S_ISREG(previous_registry.stat().st_mode):
        raise ValueError('Original regular hash registry required')
    before = local_registry_document(previous_registry.read_bytes())
    now = (now or utc_now()).replace(microsecond=0)
    expires = now + timedelta(days=7)
    destination = Path(destination)
    if not destination.parent.is_dir() or destination.parent.is_symlink():
        raise ValueError('Existing non-symlink parent required')
    _private_directory(destination)
    _private_directory(destination / 'local')
    registry = {**before, 'issuanceKind': 'USER_AUTHORIZED', 'issuedAt': stamp(now),
                'expiresAt': stamp(expires), 'credentials': []}
    delivery = {'mode': MODE, 'subject': before['subject'], 'issuedAt': stamp(now),
                'expiresAt': stamp(expires), 'credentials': []}
    for old in before['credentials']:
        secret = secrets.token_urlsafe(32)
        registry['credentials'].append({**old, 'secretHash': digest(secret)})
        delivery['credentials'].append({key: old[key] for key in ('credentialId', 'clientId', 'purpose', 'audience')} |
                                      {'environment': 'local', 'secret': secret})
    _write_new(destination / 'local/credential-registry.json', registry)
    _write_new(destination / 'issued-credentials.json', delivery)
    return {'subject': before['subject'], 'issuedAt': stamp(now), 'expiresAt': stamp(expires),
            'credentialCount': 2, 'directory': str(destination.resolve())}


@contextmanager
def registry_write_lock(path: Path):
    """One fail-closed interprocess lock for renewal, rollback and revocation."""
    lock = path.parent / '.registry-write-lock'
    lock.mkdir(mode=0o700, exist_ok=False)
    try:
        yield
    finally:
        lock.rmdir()


def revoke_credential(registry_path: Path, credential_id: str) -> None:
    with registry_write_lock(Path(registry_path)):
        _revoke_credential_unlocked(registry_path, credential_id)


def _revoke_credential_unlocked(registry_path: Path, credential_id: str) -> None:
    path = Path(registry_path)
    if path.is_symlink() or not stat.S_ISREG(path.stat().st_mode):
        raise ValueError('Regular registry file required')
    document = json.loads(path.read_text(encoding='utf-8'))
    matches = [r for r in document['credentials'] if r['credentialId'] == credential_id]
    if len(matches) != 1:
        raise ValueError('Unknown credential ID')
    matches[0]['enabled'] = False
    # Directory bind mounts preserve atomic replacement; direct file bind mounts do not.
    fd, name = tempfile.mkstemp(prefix='.revocation-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            json.dump(document, stream, ensure_ascii=False, indent=2)
            stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
        os.chmod(name, stat.S_IMODE(path.stat().st_mode))
        if os.name != 'nt':
            current = path.stat()
            os.chown(name, current.st_uid, current.st_gid)
        os.replace(name, path)
    finally:
        if os.path.exists(name): os.unlink(name)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    issue = sub.add_parser('issue')
    issue.add_argument('--output-dir', type=Path, required=True)
    issue.add_argument('--subject-name', required=True)
    issue.add_argument('--subject-id')
    issue.add_argument('--include-product-catalog', action='store_true', help='Opt into PRODUCT_CATALOG for local credentials')
    issue.add_argument('--only-profile', choices=('local-knowledge',), help='Issue only the fixed isolated local profile')
    kind = issue.add_mutually_exclusive_group(required=True)
    kind.add_argument('--synthetic', action='store_true')
    kind.add_argument('--confirm-user-authorized', action='store_true')
    revoke = sub.add_parser('revoke')
    revoke.add_argument('--registry', type=Path, required=True)
    revoke.add_argument('--credential-id', required=True)
    renew = sub.add_parser('renew-local', help='Restore only the existing local subject and exact grants')
    renew.add_argument('--output-dir', type=Path, required=True)
    renew.add_argument('--previous-registry', type=Path, required=True, help='Original hash-only local registry')
    renew.add_argument('--confirm-user-authorized', action='store_true', required=True)
    args = parser.parse_args()
    try:
        if args.action == 'issue':
            result = issue_bundle(args.output_dir, subject_name=args.subject_name, subject_id=args.subject_id,
                synthetic=args.synthetic, user_authorized=args.confirm_user_authorized,
                include_product_catalog=args.include_product_catalog, only_profile=args.only_profile)
        elif args.action == 'renew-local':
            result = renew_local_bundle(args.output_dir, previous_registry=args.previous_registry,
                                        user_authorized=args.confirm_user_authorized)
        else:
            revoke_credential(args.registry, args.credential_id)
            result = {'revokedCredentialId': args.credential_id}
    except Exception:
        # No exception repr, registry contents, command output, or secret values.
        parser.exit(1, 'Acceptance credential operation failed; inspect target permissions and explicit inputs.\n')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
