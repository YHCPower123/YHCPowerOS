"""Trusted, network-isolated helper for a dedicated Linux registry volume.

Only hash registries enter this volume. The host issuer delivery file remains
private on Windows. Installing is exclusive; revocation updates this live volume.
"""
import argparse
import hashlib
import os
from pathlib import Path
import sys
import tempfile

from .issuer import revoke_credential
from .policy import PROFILES
from .service import AcceptanceAccess

DIRECTORY = Path('/run/yhcpower/acceptance')


def install(directory: Path, raw: bytes, environment: str):
    if directory.is_symlink() or not directory.is_dir() or any(directory.iterdir()) or len(raw) > 65536:
        raise ValueError('New empty registry volume required')
    fd, name = tempfile.mkstemp(prefix='.install-', dir=directory)
    temporary = Path(name)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        # Same strict validator as runtime: excludes delivery secrets/expanded grants.
        AcceptanceAccess(environment, temporary).read_registry()
        os.chown(temporary, 10001, 10001)
        os.chmod(temporary, 0o600)
        os.chown(directory, 10001, 10001)
        os.chmod(directory, 0o700)
        # link is exclusive even if another installer raced us.
        os.link(temporary, directory / 'credential-registry.json')
    finally:
        temporary.unlink(missing_ok=True)


def revoke(directory: Path, environment: str, credential_id: str):
    if directory.is_symlink() or not directory.is_dir(): raise ValueError('Registry volume required')
    path = directory / 'credential-registry.json'
    AcceptanceAccess(environment, path).read_registry()
    if credential_id not in {PROFILES[environment].credential_id(p) for p in ('ADMIN', 'DESKTOP')}:
        raise ValueError('Credential belongs to a different profile')
    revoke_credential(path, credential_id)


def _replace_local_locked(directory: Path, raw: bytes, expected_previous_sha256: str):
    """Authorized local renewal, never overwrite an unknown profile or grants.

    The old hash registry stays in this same private volume for exact rollback.
    Install remains exclusive; this is a separately requested replacement action.
    """
    from .issuer import local_registry_document
    import stat
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError('Original local registry directory required')
    # The restored daily volume's root is historically 0755/root, with a
    # 0600/10001 hash registry. Preserve that original boundary; no group/other
    # write is accepted and no delivery secrets ever enter this directory.
    if directory.stat().st_mode & 0o022:
        raise ValueError('Non-writable original registry directory required')
    path = directory / 'credential-registry.json'
    if path.is_symlink() or not stat.S_ISREG(path.stat().st_mode) or path.stat().st_mode & 0o077:
        raise ValueError('Private original registry required')
    previous = path.read_bytes()
    if hashlib.sha256(previous).hexdigest() != expected_previous_sha256:
        raise ValueError('Original registry changed')
    before = local_registry_document(previous)
    after = local_registry_document(raw)
    if after['subject'] != before['subject'] or after['issuanceKind'] != 'USER_AUTHORIZED':
        raise ValueError('Original subject required')
    from .policy import parse_stamp, utc_now
    if not parse_stamp(after['issuedAt']) <= utc_now() < parse_stamp(after['expiresAt']):
        raise ValueError('Current seven-day issuance required')
    def grants(data):
        return {c['purpose']: {k:v for k,v in c.items() if k != 'secretHash'} for c in data['credentials']}
    if grants(before) != grants(after):
        raise ValueError('Local restoration cannot change grants')
    if any(a['secretHash'] == b['secretHash'] for a in before['credentials'] for b in after['credentials']):
        raise ValueError('New issuance required')
    fd, name = tempfile.mkstemp(prefix='.renew-', dir=directory)
    temporary = Path(name)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        os.chown(temporary, 10001, 10001); os.chmod(temporary, 0o600)
        # Re-check immediately before the exclusive backup link. Concurrent
        # renewals sharing the same expected bytes cannot both proceed.
        if path.read_bytes() != previous:
            raise ValueError('Original registry changed')
        backup = directory / ('previous-' + expected_previous_sha256 + '.json')
        try:
            os.link(path, backup)
        except FileExistsError:
            # A failed replacement or guarded rollback keeps the old backup.
            # Reuse only the exact private original; never delete or overwrite it.
            info = backup.lstat()
            if (not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077
                    or info.st_uid != path.stat().st_uid or backup.read_bytes() != previous):
                raise ValueError('Original backup changed') from None
        _sync_directory(directory)  # The rollback directory entry precedes live replacement.
        if path.read_bytes() != previous:
            raise ValueError('Original registry changed')
        os.replace(temporary, path)
        _sync_directory(directory)
    finally:
        temporary.unlink(missing_ok=True)



def _sync_directory(directory):
    if os.name == 'posix':
        fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)


def replace_local(directory: Path, raw: bytes, expected_previous_sha256: str):
    from .issuer import registry_write_lock
    with registry_write_lock(directory / 'credential-registry.json'):
        _replace_local_locked(directory, raw, expected_previous_sha256)


def restore_local(directory: Path, expected_current_sha256: str, previous_sha256: str):
    """Restore this renewal's exact retained registry, refusing foreign changes."""
    from .issuer import registry_write_lock, local_registry_document
    import re
    if not all(re.fullmatch('[a-f0-9]{64}', s) for s in (expected_current_sha256, previous_sha256)):
        raise ValueError('Exact rollback fingerprints required')
    path = directory / 'credential-registry.json'
    with registry_write_lock(path):
        old = directory / ('previous-' + previous_sha256 + '.json')
        if directory.is_symlink() or path.is_symlink() or old.is_symlink():
            raise ValueError('Regular original local files required')
        current = path.read_bytes(); previous = old.read_bytes()
        if hashlib.sha256(current).hexdigest() != expected_current_sha256 or hashlib.sha256(previous).hexdigest() != previous_sha256:
            raise ValueError('Rollback registry changed')
        a = local_registry_document(current); b = local_registry_document(previous)
        if a['subject'] != b['subject'] or [{k:v for k,v in c.items() if k!='secretHash'} for c in a['credentials']] != [{k:v for k,v in c.items() if k!='secretHash'} for c in b['credentials']]:
            raise ValueError('Rollback grant mismatch')
        fd, name = tempfile.mkstemp(prefix='.restore-', dir=directory)
        temporary = Path(name)
        try:
            with os.fdopen(fd, 'wb') as stream:
                stream.write(previous); stream.flush(); os.fsync(stream.fileno())
            os.chown(temporary, 10001, 10001); os.chmod(temporary, 0o600)
            if path.read_bytes() != current: raise ValueError('Rollback registry changed')
            os.replace(temporary, path); _sync_directory(directory)
        finally: temporary.unlink(missing_ok=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('install', 'revoke', 'renew-local', 'restore-local'))
    parser.add_argument('--environment', required=True, choices=PROFILES)
    parser.add_argument('--credential-id')
    parser.add_argument('--expected-current-sha256')
    parser.add_argument('--previous-sha256')
    args = parser.parse_args()
    try:
        if args.action == 'install': install(DIRECTORY, sys.stdin.buffer.read(65537), args.environment)
        elif args.action == 'revoke': revoke(DIRECTORY, args.environment, args.credential_id)
        elif args.environment != 'local': raise ValueError('Local restoration only')
        elif args.action == 'renew-local': replace_local(DIRECTORY, sys.stdin.buffer.read(65537), args.expected_current_sha256)
        else: restore_local(DIRECTORY, args.expected_current_sha256, args.previous_sha256)
    except Exception:
        parser.exit(1, 'Runtime registry operation failed; no credential content disclosed.\n')
    print('Runtime registry operation completed.')


if __name__ == '__main__': main()
