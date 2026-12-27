import datetime
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("scan", HERE / "scan.py")
scan = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scan)


class BaselineTests(unittest.TestCase):
    def setUp(self):
        self.finding = {
            "ident": "sample",
            "locations": [{
                "symbolic": {"route": "step", "key": {"Local": {"verbatim_path": "workflow"}}},
                "concrete": {"feature": "synthetic input"},
            }],
        }
        self.entry = {
            "fingerprint": scan.fingerprint(self.finding),
            "count": 1,
            "audit": "sample",
            "path": "workflow",
            "reason": "reviewed",
            "expires": "2027-03-31",
        }
        self.today = datetime.date(2026, 12, 27)

    def test_exact_finding_only(self):
        self.assertEqual(scan.check_baseline([self.finding], [self.entry], self.today), (1, 0, 0))
        self.assertEqual(scan.check_baseline([self.finding] * 2, [self.entry], self.today), (2, 1, 0))
        changed = {**self.finding, "ident": "other"}
        self.assertEqual(scan.check_baseline([changed], [self.entry], self.today), (1, 1, 0))

    def test_expired_and_malformed_exceptions(self):
        self.assertEqual(
            scan.check_baseline([self.finding], [self.entry], datetime.date(2027, 4, 1)),
            (1, 1, 1),
        )
        self.assertEqual(
            scan.check_baseline([], [self.entry], datetime.date(2027, 4, 1)),
            (0, 0, 1),
        )
        for entry in [
            {**self.entry, "reason": ""},
            {**self.entry, "count": 0},
            {**self.entry, "count": True},
            {**self.entry, "expires": "never"},
            {**self.entry, "fingerprint": "bad"},
            {**self.entry, "audit": "other"},
            {**self.entry, "path": "other"},
        ]:
            with self.assertRaises(ValueError):
                scan.check_baseline([self.finding], [entry], self.today)

    def test_raw_error_does_not_escape(self):
        secret = "SYNTHETIC_PRIVATE_INPUT"
        with tempfile.TemporaryDirectory() as directory:
            tool = Path(directory) / "tool"
            tool.write_text(f"#!/bin/sh\necho {secret} >&2\nexit 2\n")
            tool.chmod(0o755)
            result = subprocess.run(
                [sys.executable, str(HERE / "scan.py"), "gitleaks", str(tool)],
                capture_output=True, text=True,
            )
        self.assertEqual(result.returncode, 2)
        self.assertNotIn(secret, result.stdout + result.stderr)

    def test_finding_exit_is_distinct_from_tool_error(self):
        with tempfile.TemporaryDirectory() as directory:
            tool = Path(directory) / "tool"
            baseline = Path(directory) / "baseline.json"
            baseline.write_text("[]")
            data = json.dumps([self.finding], separators=(",", ":"))
            tool.write_text("#!/bin/sh\nprintf '%s' '" + data + "'\nexit 14\n")
            tool.chmod(0o755)
            result = subprocess.run(
                [sys.executable, str(HERE / "scan.py"), "zizmor", str(tool), str(baseline)],
                capture_output=True, text=True,
            )
            self.assertEqual(result.returncode, 10)
            self.assertIn("new or expired: 1", result.stdout)
            self.assertNotIn("synthetic input", result.stdout + result.stderr)
            tool.write_text("#!/bin/sh\necho '[{}]'\nexit 14\n")
            result = subprocess.run(
                [sys.executable, str(HERE / "scan.py"), "zizmor", str(tool), str(baseline)],
                capture_output=True, text=True,
            )
            self.assertEqual(result.returncode, 2)

    def test_malformed_baseline_is_a_sanitized_error(self):
        for entries in ({}, "SYNTHETIC_PRIVATE_INPUT"):
            with self.subTest(entries=entries), tempfile.TemporaryDirectory() as directory:
                tool = Path(directory) / "tool"
                tool.write_text("#!/bin/sh\necho '[]'\n")
                tool.chmod(0o755)
                baseline = Path(directory) / "baseline.json"
                baseline.write_text(json.dumps(entries))
                result = subprocess.run(
                    [sys.executable, str(HERE / "scan.py"), "zizmor", str(tool), str(baseline)],
                    capture_output=True, text=True,
                )
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stderr, "Scanner error: unable to complete the scan.\n")

    def test_gitleaks_only_accepts_null_or_a_list_as_a_clean_report(self):
        for report, expected in [("null", 0), ("[]", 0), ("{}", 2), ("false", 2)]:
            with self.subTest(report=report), tempfile.TemporaryDirectory() as directory:
                tool = Path(directory) / "tool"
                tool.write_text(
                    "#!/bin/sh\nwhile [ \"$1\" != --report-path ]; do shift; done\n"
                    f"printf '%s' '{report}' > \"$2\"\n"
                )
                tool.chmod(0o755)
                result = subprocess.run(
                    [sys.executable, str(HERE / "scan.py"), "gitleaks", str(tool)],
                    capture_output=True, text=True,
                )
                self.assertEqual(result.returncode, expected)

    def test_digest_mismatch_fails_before_extraction(self):
        install_spec = importlib.util.spec_from_file_location("install", HERE / "install.py")
        install = importlib.util.module_from_spec(install_spec)
        install_spec.loader.exec_module(install)
        from io import BytesIO
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(install.urllib.request, "urlopen", return_value=BytesIO(b"modified")):
                with self.assertRaises(ValueError):
                    install.install("zizmor", Path(directory))
            self.assertEqual(list(Path(directory).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
