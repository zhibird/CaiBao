"""Exercise real OS handles, including Windows byte-range locks."""

import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest

from app.core.file_lock import open_locked


def test_process_lock_does_not_depend_on_file_contents(tmp_path):
    lock = tmp_path / "写入.lock"
    lock.write_bytes(b"stable")
    with open_locked(lock):
        child = subprocess.run(
            [sys.executable, "-c", """
from pathlib import Path
import sys
from app.core.file_lock import open_locked
try:
    with open_locked(Path(sys.argv[1]), blocking=False):
        raise AssertionError('concurrent writer admitted')
except BlockingIOError:
    pass
""", str(lock)],
            capture_output=True, text=True, timeout=10,
        )
        assert child.returncode == 0, child.stderr
        with open_locked(tmp_path / "unrelated.lock", blocking=False):
            pass
    with open_locked(lock, blocking=False):
        pass
    assert lock.read_bytes() == b"stable"


def test_blocking_writer_waits_for_handle_to_close_even_after_error(tmp_path):
    lock = tmp_path / "empty.lock"
    started = Event()

    def write():
        started.set()
        with open_locked(lock):
            return "resumed"

    with ThreadPoolExecutor(max_workers=1) as pool:
        with pytest.raises(ValueError), open_locked(lock):
            next_writer = pool.submit(write)
            assert started.wait(5)
            with pytest.raises(TimeoutError):
                next_writer.result(timeout=0.1)
            raise ValueError("writer failed")
        assert next_writer.result(timeout=5) == "resumed"
    assert lock.stat().st_size == 0
