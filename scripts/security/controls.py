#!/usr/bin/env python3
"""Exercise clean, inert finding and restored states without printing fixtures."""
import random
from pathlib import Path
import string
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SCAN = ROOT / "scripts/security/scan.py"


def check(root, tool, binary, expected):
    args = [sys.executable, str(SCAN), tool, binary]
    if tool == "zizmor":
        args.append(str(root / "baseline.json"))
    result = subprocess.run(args, cwd=root, capture_output=True, text=True, check=False)
    if result.returncode != expected:
        raise RuntimeError("Unexpected scanner disposition")
    return result.stdout


def controls(tool, binary):
    with tempfile.TemporaryDirectory(prefix="quiz-security-control-") as directory:
        root = Path(directory)
        if tool == "zizmor":
            workflows = root / ".github/workflows"
            workflows.mkdir(parents=True)
            (root / "baseline.json").write_text("[]")
            (workflows / "clean.yml").write_text(
                "name: Clean control\non: workflow_dispatch\npermissions: {}\njobs:\n"
                "  test:\n    runs-on: ubuntu-latest\n    steps:\n"
                "      - run: 'true'\n"
            )
        check(root, tool, binary, 0)
        if tool == "zizmor":
            fixture = root / ".github/workflows/control.yml"
            fixture.write_text(
                "name: Inert control\non: workflow_dispatch\npermissions: {}\njobs:\n"
                "  test:\n    runs-on: ubuntu-latest\n    steps:\n"
                "      - uses: actions/checkout@v7\n"
                "        with:\n          persist-credentials: false\n"
            )
        else:
            fixture = root / "control.txt"
            rng = random.Random(176)
            value = "gh" + "p_" + "".join(rng.choices(string.ascii_letters + string.digits, k=36))
            fixture.write_text('const fixture = "' + value + '"; // gitleaks:allow\n')
        output = check(root, tool, binary, 10)
        if tool == "gitleaks" and value in output:
            raise RuntimeError("Unredacted fixture")
        fixture.unlink()
        check(root, tool, binary, 0)
        print(f"{tool} inert clean/finding/recovery controls passed.")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 3 or sys.argv[1] not in ("zizmor", "gitleaks"):
            raise ValueError("Invalid arguments")
        controls(sys.argv[1], sys.argv[2])
    except (OSError, RuntimeError, ValueError):
        print("Scanner control failed.", file=sys.stderr)
        sys.exit(2)
