"""Private Win32 issuance files using only Python's standard library.

No PowerShell, account-name lookup, privilege elevation, or parent ACL mutation.
All descriptor reads use the created/opened handle before secret bytes are written.
"""
import ctypes as C
from ctypes import wintypes as W
from contextlib import contextmanager
import os
from pathlib import Path

SYSTEM = 'S-1-5-18'
FULL_ACCESS = 0x1F01FF


def validate_security(snapshot, user_sid, *, directory):
    expected = {(0, 3 if directory else 0, FULL_ACCESS, user_sid),
                (0, 3 if directory else 0, FULL_ACCESS, SYSTEM)}
    aces = snapshot['aces']
    if (user_sid == SYSTEM or snapshot['owner'] != user_sid or not snapshot['protected']
            or snapshot['reparse'] or aces is None or len(aces) != 2 or set(aces) != expected):
        raise OSError('WINDOWS_ACL_VERIFICATION_FAILED')


class SecurityAttributes(C.Structure):
    _fields_ = [('length', W.DWORD), ('descriptor', C.c_void_p), ('inherit_handle', W.BOOL)]


class AclSize(C.Structure):
    _fields_ = [('count', W.DWORD), ('used', W.DWORD), ('free', W.DWORD)]


class AllowedAce(C.Structure):
    _fields_ = [('type', W.BYTE), ('flags', W.BYTE), ('size', W.WORD),
                ('mask', W.DWORD), ('sid_start', W.DWORD)]


class AttributeTag(C.Structure):
    _fields_ = [('attributes', W.DWORD), ('reparse_tag', W.DWORD)]


class NativeWindows:
    def __init__(self):
        if os.name != 'nt': raise OSError('WINDOWS_ACL_REQUIRES_WINDOWS')
        self.kernel = C.WinDLL('kernel32', use_last_error=True)
        self.security = C.WinDLL('advapi32', use_last_error=True)
        ptr = C.c_void_p
        pp = C.POINTER(ptr)
        signatures = {
            'GetCurrentProcess': (W.HANDLE, []),
            'CloseHandle': (W.BOOL, [W.HANDLE]),
            'LocalFree': (ptr, [ptr]),
            'CreateDirectoryW': (W.BOOL, [W.LPCWSTR, C.POINTER(SecurityAttributes)]),
            'CreateFileW': (W.HANDLE, [W.LPCWSTR, W.DWORD, W.DWORD, C.POINTER(SecurityAttributes), W.DWORD, W.DWORD, W.HANDLE]),
            'GetFileAttributesW': (W.DWORD, [W.LPCWSTR]),
            'GetFileInformationByHandleEx': (W.BOOL, [W.HANDLE, C.c_int, ptr, W.DWORD]),
        }
        for name, (result, args) in signatures.items():
            function = getattr(self.kernel, name); function.restype = result; function.argtypes = args
        signatures = {
            'OpenProcessToken': (W.BOOL, [W.HANDLE, W.DWORD, C.POINTER(W.HANDLE)]),
            'GetTokenInformation': (W.BOOL, [W.HANDLE, C.c_int, ptr, W.DWORD, C.POINTER(W.DWORD)]),
            'ConvertSidToStringSidW': (W.BOOL, [ptr, pp]),
            'ConvertStringSecurityDescriptorToSecurityDescriptorW': (W.BOOL, [W.LPCWSTR, W.DWORD, pp, C.POINTER(W.DWORD)]),
            'GetSecurityInfo': (W.DWORD, [W.HANDLE, C.c_int, W.DWORD, pp, pp, pp, pp, pp]),
            'GetSecurityDescriptorControl': (W.BOOL, [ptr, C.POINTER(W.WORD), C.POINTER(W.DWORD)]),
            'GetAclInformation': (W.BOOL, [ptr, ptr, W.DWORD, C.c_int]),
            'GetAce': (W.BOOL, [ptr, W.DWORD, pp]),
        }
        for name, (result, args) in signatures.items():
            function = getattr(self.security, name); function.restype = result; function.argtypes = args
        self.user_sid = self._user_sid()
        if self.user_sid == SYSTEM: raise OSError('WINDOWS_ACL_INTERACTIVE_USER_REQUIRED')

    @staticmethod
    def _check(ok, stage):
        if not ok: raise OSError(f'WINDOWS_ACL_{stage}:{C.get_last_error()}')

    def _sid(self, pointer):
        value = C.c_void_p()
        self._check(self.security.ConvertSidToStringSidW(pointer, C.byref(value)), 'SID')
        try: return C.wstring_at(value)
        finally: self.kernel.LocalFree(value)

    def _user_sid(self):
        token, size = W.HANDLE(), W.DWORD()
        self._check(self.security.OpenProcessToken(self.kernel.GetCurrentProcess(), 0x8, C.byref(token)), 'TOKEN')
        try:
            self.security.GetTokenInformation(token, 1, None, 0, C.byref(size))
            self._check(size.value > 0, 'TOKEN_SIZE')
            buffer = C.create_string_buffer(size.value)
            self._check(self.security.GetTokenInformation(token, 1, buffer, size, C.byref(size)), 'TOKEN_USER')
            # TOKEN_USER begins with SID_AND_ATTRIBUTES.Sid; the backing buffer remains alive.
            return self._sid(C.cast(buffer, C.POINTER(C.c_void_p))[0])
        finally: self.kernel.CloseHandle(token)

    @contextmanager
    def _attributes(self, directory):
        flags = 'OICI' if directory else ''
        sddl = f'O:{self.user_sid}D:P(A;{flags};FA;;;SY)(A;{flags};FA;;;{self.user_sid})'
        descriptor = C.c_void_p()
        self._check(self.security.ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, C.byref(descriptor), None), 'DESCRIPTOR')
        try: yield SecurityAttributes(C.sizeof(SecurityAttributes), descriptor, False)
        finally: self.kernel.LocalFree(descriptor)

    def _parents(self, path):
        path = Path(os.path.abspath(path))
        # Never traverse a junction/symlink into a different ACL scope, or create parents.
        for parent in path.parents:
            attributes = self.kernel.GetFileAttributesW(str(parent))
            self._check(attributes != 0xFFFFFFFF, 'PARENT')
            if attributes & 0x400 or not attributes & 0x10:
                raise OSError('WINDOWS_ACL_PARENT_REPARSE_OR_NOT_DIRECTORY')
        return path

    def _snapshot(self, handle):
        descriptor, owner, dacl = C.c_void_p(), C.c_void_p(), C.c_void_p()
        error = self.security.GetSecurityInfo(handle, 1, 0x5, C.byref(owner), None, C.byref(dacl), None, C.byref(descriptor))
        if error: raise OSError(f'WINDOWS_ACL_READ:{error}')
        try:
            control, revision, attributes = W.WORD(), W.DWORD(), AttributeTag()
            self._check(self.security.GetSecurityDescriptorControl(descriptor, C.byref(control), C.byref(revision)), 'CONTROL')
            self._check(self.kernel.GetFileInformationByHandleEx(handle, 9, C.byref(attributes), C.sizeof(attributes)), 'FILE_ATTRIBUTES')
            aces = None
            if dacl.value and control.value & 0x4:
                size = AclSize()
                self._check(self.security.GetAclInformation(dacl, C.byref(size), C.sizeof(size), 2), 'ACL_SIZE')
                if size.count != 2: raise OSError('WINDOWS_ACL_ACE_COUNT')
                aces = []
                for index in range(size.count):
                    pointer = C.c_void_p()
                    self._check(self.security.GetAce(dacl, index, C.byref(pointer)), 'ACE')
                    ace = C.cast(pointer, C.POINTER(AllowedAce)).contents
                    if ace.type != 0 or ace.size < C.sizeof(AllowedAce): raise OSError('WINDOWS_ACL_ACE_TYPE')
                    aces.append((ace.type, ace.flags, ace.mask, self._sid(pointer.value + AllowedAce.sid_start.offset)))
            return dict(owner=self._sid(owner), protected=bool(control.value & 0x1000),
                        reparse=bool(attributes.attributes & 0x400), aces=aces)
        finally: self.kernel.LocalFree(descriptor)

    def _verify_handle(self, handle, directory):
        validate_security(self._snapshot(handle), self.user_sid, directory=directory)

    def verify_path(self, path, *, directory):
        path = self._parents(path)
        handle = self.kernel.CreateFileW(str(path), 0x20000 | 0x80, 0, None, 3,
            0x200000 | (0x2000000 if directory else 0), None)
        self._check(handle != C.c_void_p(-1).value, 'OPEN')
        try: self._verify_handle(handle, directory)
        finally: self.kernel.CloseHandle(handle)

    def create_directory(self, path):
        path = self._parents(path)
        with self._attributes(True) as attributes:
            self._check(self.kernel.CreateDirectoryW(str(path), C.byref(attributes)), 'CREATE_DIRECTORY')
        self.verify_path(path, directory=True)

    def open_new_file(self, path):
        import msvcrt
        path = self._parents(path)
        self.verify_path(path.parent, directory=True)
        with self._attributes(False) as attributes:
            handle = self.kernel.CreateFileW(str(path), 0x40000000 | 0x20000 | 0x80, 0, C.byref(attributes), 1, 0x80 | 0x200000, None)
        self._check(handle != C.c_void_p(-1).value, 'CREATE_FILE')
        try:
            self._verify_handle(handle, False)
            fd = msvcrt.open_osfhandle(handle, os.O_WRONLY | os.O_BINARY)
        except Exception:
            self.kernel.CloseHandle(handle)
            raise
        return fd  # fd owns the handle until issuer closes the stream.


def create_private_directory(path):
    NativeWindows().create_directory(path)


def open_private_file(path):
    return NativeWindows().open_new_file(path)
