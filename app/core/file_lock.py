"""Cross-process locks for local sidecars. Closing the handle releases the lock."""

from __future__ import annotations

import errno
import os
import time
from pathlib import Path
from typing import BinaryIO

if os.name == "nt":
    import msvcrt
else:
    import fcntl


def open_locked(path: Path, *, blocking: bool = True) -> BinaryIO:
    """Open a stable lock file, or raise BlockingIOError for a busy lease.

    The lock sidecar must not be replaced, unlinked or used for data. Windows
    allows locking one byte past EOF even when the file is empty. Always lock
    the same byte, independent of any previous contents.
    """
    handle = os.fdopen(os.open(path, os.O_CREAT | os.O_RDWR, 0o600), "r+b")
    try:
        if os.name == "nt":
            while True:
                try:
                    msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError as exc:
                    if exc.errno not in (errno.EACCES, errno.EAGAIN):
                        raise
                    if not blocking:
                        raise BlockingIOError(errno.EAGAIN, "Lock in use") from exc
                    time.sleep(0.025)
        else:
            flags = fcntl.LOCK_EX if blocking else fcntl.LOCK_EX | fcntl.LOCK_NB
            fcntl.flock(handle.fileno(), flags)
        return handle
    except BaseException:
        handle.close()
        raise
