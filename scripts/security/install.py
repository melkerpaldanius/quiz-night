#!/usr/bin/env python3
"""Download pinned Linux scanner archives and verify before extraction."""
import hashlib
import io
from pathlib import Path
import sys
import tarfile
import urllib.request
import zipfile

TOOLS = {
    "zizmor": {
        "url": "https://files.pythonhosted.org/packages/49/bf/89961bcb9034e7c25af39f6e9d65d37eff9314b49034c2e2bb70ae42d818/zizmor-1.33.1-py3-none-manylinux_2_28_x86_64.whl",
        "sha256": "49eb92a95347e7da58c3123e4d5b297dbb6fe8ecc328e9db68df14c08e25e151",
        "member": "zizmor-1.33.1.data/scripts/zizmor",
    },
    "gitleaks": {
        "url": "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz",
        "sha256": "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
        "member": "gitleaks",
    },
}


def install(name, destination):
    info = TOOLS[name]
    with urllib.request.urlopen(info["url"], timeout=60) as response:
        archive = response.read()
    if hashlib.sha256(archive).hexdigest() != info["sha256"]:
        raise ValueError("Archive digest mismatch")
    if name == "zizmor":
        with zipfile.ZipFile(io.BytesIO(archive)) as source:
            binary = source.read(info["member"])
    else:
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as source:
            member = source.getmember(info["member"])
            if not member.isfile():
                raise ValueError("Invalid archive member")
            file = source.extractfile(member)
            if file is None:
                raise ValueError("Missing binary")
            binary = file.read()
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / name
    target.write_bytes(binary)
    target.chmod(0o755)
    print(f"Installed verified {name}.")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 3 or sys.argv[1] not in TOOLS:
            raise ValueError("Invalid arguments")
        install(sys.argv[1], Path(sys.argv[2]))
    except Exception:
        # URLs and local paths do not belong in workflow logs.
        print("Scanner setup failed.", file=sys.stderr)
        sys.exit(2)
