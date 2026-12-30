"""Policy checks for the required checkout scan and ignored private files."""
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[2]


class RequiredGuardTests(unittest.TestCase):
    def test_private_file_names_are_ignored(self):
        names = [".env", ".env.local", "nested/.env.production", ".dev.vars", "nested/.dev.vars.local", "private.key", "nested/private.pem", "private.p12", "private.pfx", "private.jks", "private.keystore", "private.p8", "private.ppk", "nested/id_rsa", "id_ecdsa", "id_ed25519"]
        result = subprocess.run(["git", "check-ignore", "--no-index", "--stdin"], input="\n".join(names) + "\n", text=True, capture_output=True, cwd=ROOT, check=False)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(set(result.stdout.splitlines()), set(names))

    def test_required_checks_run_verified_gitleaks_unconditionally(self):
        text = (ROOT / ".github/workflows/checks.yml").read_text()
        job = text.split("  checks:\n", 1)[1].split("\n  phones:", 1)[0]
        steps = [
            '      - name: Test scan policy\n        run: python3 -m unittest discover -s scripts/security -p \'test_*.py\'\n',
            '      - name: Install verified Gitleaks\n        run: python3 scripts/security/install.py gitleaks "$RUNNER_TEMP/quiz-security"\n',
            '      - name: Verify Gitleaks controls\n        run: python3 scripts/security/controls.py gitleaks "$RUNNER_TEMP/quiz-security/gitleaks"\n',
            '      - name: Verify Gitleaks history controls\n        run: python3 scripts/security/controls.py gitleaks-history "$RUNNER_TEMP/quiz-security/gitleaks"\n',
            '      - name: Scan reachable history\n        run: python3 scripts/security/scan.py gitleaks-history "$RUNNER_TEMP/quiz-security/gitleaks"\n',
            '      - name: Scan checked-out files\n        run: python3 scripts/security/scan.py gitleaks "$RUNNER_TEMP/quiz-security/gitleaks"\n',
        ]
        self.assertIn("          fetch-depth: 0\n", job)
        self.assertNotIn("continue-on-error:", job)
        self.assertNotIn("    if:", job.split("    steps:", 1)[0])
        for step in steps:
            block = job.split(step, 1)[1].split("\n      - ", 1)[0]
            self.assertNotIn("        if:", block)
            self.assertNotIn("        continue-on-error:", block)
        positions = [job.index(step) for step in steps]
        self.assertEqual(positions, sorted(positions))
        advisory = (ROOT / ".github/workflows/security-advisory.yml").read_text()
        self.assertNotIn("  gitleaks:", advisory)
        self.assertIn("  zizmor:", advisory)


if __name__ == "__main__":
    unittest.main()
