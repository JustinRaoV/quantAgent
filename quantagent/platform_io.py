"""Small OS boundary for the web server and on-disk research locks."""

import errno
import os
from pathlib import Path
from typing import IO


def lock_exclusive(stream: IO):
    """Fail immediately rather than queue. Closing the stream releases the lock."""
    if os.name == "nt":
        import msvcrt

        stream.seek(0)
        try:
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            if exc.errno in (errno.EACCES, errno.EDEADLK):
                raise BlockingIOError from exc
            raise
    else:
        import fcntl

        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)


def private_directory(folder: Path) -> bool:
    # Windows relies on the current user's profile ACLs, not POSIX mode bits.
    return os.name == "nt" or folder.stat().st_mode & 0o077 == 0
