"""Launch an inert Python CLI with real pipes and a real process on every OS."""

import os
from pathlib import Path
import shlex
import stat
import subprocess
import sys


def fake_cli_executable(script: Path, monkeypatch) -> str:
    if os.name != "nt":
        wrapper = script.with_suffix("")
        wrapper.write_text(
            "#!/bin/sh\nexec " + shlex.quote(sys.executable) + " -X utf8 "
            + shlex.quote(str(script)) + ' "$@"\n',
            encoding="utf-8",
        )
        wrapper.chmod(wrapper.stat().st_mode | stat.S_IXUSR)
        return str(wrapper)

    # Windows has no shebang dispatch. Intercept only the fixture executable,
    # preserving argv boundaries, env isolation, timeouts and process cleanup.
    spawn = subprocess.Popen

    def launch(command, *args, **kwargs):
        if isinstance(command, list) and command and command[0] == sys.executable:
            command = [sys.executable, "-X", "utf8", str(script), *command[1:]]
        return spawn(command, *args, **kwargs)

    monkeypatch.setattr(subprocess, "Popen", launch)
    return sys.executable
