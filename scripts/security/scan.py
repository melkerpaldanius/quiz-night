#!/usr/bin/env python3
"""Run offline scanners and emit only sanitized dispositions."""
import collections
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile


def fingerprint(finding):
    locations = [
        {
            "symbolic": location["symbolic"],
            "feature": location["concrete"]["feature"],
        }
        for location in finding["locations"]
    ]
    data = {"ident": finding["ident"], "locations": locations}
    canonical = json.dumps(data, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def check_baseline(findings, entries, today):
    if not isinstance(entries, list):
        raise ValueError("Invalid baseline")
    counts = collections.Counter(fingerprint(finding) for finding in findings)
    remaining = counts.copy()
    metadata = {
        fingerprint(finding): (
            finding["ident"],
            finding["locations"][0]["symbolic"]["key"]["Local"]["verbatim_path"],
        )
        for finding in findings
    }
    expired = 0
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"fingerprint", "count", "reason", "expires", "audit", "path"}:
            raise ValueError("Invalid exception fields")
        if not all(isinstance(entry[key], str) and entry[key].strip() for key in ("reason", "audit", "path")) or type(entry["count"]) is not int or entry["count"] < 1:
            raise ValueError("Invalid exception")
        if len(entry["fingerprint"]) != 64 or any(c not in "0123456789abcdef" for c in entry["fingerprint"]):
            raise ValueError("Invalid exception fingerprint")
        expires = datetime.date.fromisoformat(entry["expires"])
        expected = metadata.get(entry["fingerprint"])
        if expected and expected != (entry["audit"], entry["path"]):
            raise ValueError("Exception metadata mismatch")
        count = min(entry["count"], remaining[entry["fingerprint"]])
        if expires < today:
            expired += 1
        else:
            remaining[entry["fingerprint"]] -= count
    return sum(counts.values()), sum(remaining.values()), expired


def run_zizmor(binary, baseline):
    proc = subprocess.run(
        [binary, "--offline", "--no-config", "--no-ignores", "--strict-collection", "--format", "json", ".github/workflows"],
        capture_output=True, text=True, check=False,
    )
    if proc.returncode not in (0, 10, 11, 12, 13, 14):
        raise RuntimeError("zizmor failed")
    findings = json.loads(proc.stdout)
    if not isinstance(findings, list) or (proc.returncode == 0) != (len(findings) == 0):
        raise RuntimeError("zizmor returned inconsistent results")
    entries = json.loads(Path(baseline).read_text())
    total, unmatched, expired = check_baseline(findings, entries, datetime.date.today())
    print(f"zizmor findings: {total}; new or expired: {unmatched}; expired: {expired}")
    return 10 if unmatched or expired else 0


def run_gitleaks(binary, history=False):
    if history:
        state = subprocess.run(
            ["git", "rev-parse", "--is-shallow-repository"],
            capture_output=True, text=True, check=False,
        )
        if state.returncode != 0 or state.stdout.strip() != "false":
            raise RuntimeError("Git history unavailable")
    with tempfile.TemporaryDirectory(prefix="quiz-security-") as directory:
        report = Path(directory) / "report.json"
        config = Path(directory) / "config.toml"
        config.write_text("[extend]\nuseDefault = true\n")
        ignore = Path(directory) / "empty.ignore"
        ignore.write_text("")
        proc = subprocess.run(
            [binary, "git" if history else "dir", "--no-banner", "--log-level", "error", "--redact=100",
             "--exit-code", "10", "--report-format", "json", "--report-path", str(report),
             "--config", str(config), "--gitleaks-ignore-path", str(ignore),
             "--ignore-gitleaks-allow", *(["--log-opts=--full-history --diff-merges=first-parent HEAD"] if history else []), "."],
            capture_output=True, text=True, check=False,
        )
        if proc.returncode not in (0, 10) or not report.exists():
            raise RuntimeError("gitleaks failed")
        findings = json.loads(report.read_text())
        if findings is None:
            findings = []
        if not isinstance(findings, list) or (proc.returncode == 0) != (len(findings) == 0):
            raise RuntimeError("gitleaks returned inconsistent results")
        print(f"gitleaks {'history' if history else 'checkout'} findings: {len(findings)}")
        return 10 if findings else 0


def main():
    try:
        if len(sys.argv) == 4 and sys.argv[1] == "zizmor":
            return run_zizmor(sys.argv[2], sys.argv[3])
        if len(sys.argv) == 3 and sys.argv[1] in ("gitleaks", "gitleaks-history"):
            return run_gitleaks(sys.argv[2], history=sys.argv[1] == "gitleaks-history")
        raise ValueError("Invalid arguments")
    except (OSError, ValueError, LookupError, TypeError, RuntimeError):
        # Tool output, paths and exception text can contain sensitive input.
        print("Scanner error: unable to complete the scan.", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
