# Advisory security scans

The **Advisory security scans** workflow runs on pull requests, pushes to main
and manual requests with read-only repository permissions. Its two independent
jobs report findings and scanner failures in their step results. Job-level
`continue-on-error` keeps this pilot advisory. Review both jobs even if the
workflow as a whole is green. The existing checks and release rehearsal remain
separate.

The workflow downloads Linux x86-64 archives and checks these SHA-256 digests
before extracting a single named binary. The zizmor digest comes from the
PyPI 1.33.1 package metadata. The Gitleaks digest matches the v8.30.1 release
checksum manifest.

| Tool | Version | Archive SHA-256 |
| --- | --- | --- |
| zizmor | 1.33.1 | `49eb92a95347e7da58c3123e4d5b297dbb6fe8ecc328e9db68df14c08e25e151` |
| Gitleaks | 8.30.1 | `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb` |

Setup uses the network to retrieve pinned archives. Both scans run locally
without a service or account. zizmor runs offline over `.github/workflows`
with strict collection and repository ignore rules disabled. Gitleaks scans
the checked-out working tree with its built-in default rules and full redaction.
It does not scan Git history or inspect archive contents. A temporary empty
ignore file and an explicit default configuration prevent repository-local
ignore comments and files from silently hiding findings.

The baseline at `scripts/security/zizmor-baseline.json` records the existing
28 findings at main `2672a30a4c5621af8c58d1e120d11d9b9950ac9a`. They
comprise 24 mutable action references and four release-workflow cache
findings. Each entry includes the audit, path, exact finding fingerprint,
count, reason and expiry. A changed or additional finding needs separate
review. Every exception expires on 2027-03-31, including one whose original
finding is no longer present. Remove resolved entries or replace an exception
only after review, with a reason and a new explicit expiry. The fingerprint
covers the finding's symbolic location and source feature without placing
the source text in the baseline. Gitleaks had zero findings in the checked-out
baseline and currently has no exceptions.

The wrapper emits counts only. Exit 0 means no new or expired findings, 10
means findings need review, and 2 means setup, input or tool failure. A
scanner error is not a clean result. No report or scanner stderr is uploaded.
For investigation, run the relevant scanner locally in an isolated checkout.
Inspect any report privately, and publish only sanitized findings. Do not
commit scanner reports.

On Linux x86-64 with Python 3, run the same entry points from the repository
root. Replace the temporary directory with a location outside the checkout.

```sh
python3 -m unittest discover -s scripts/security -p 'test_*.py'
python3 scripts/security/install.py zizmor /path/to/tools
python3 scripts/security/install.py gitleaks /path/to/tools
python3 scripts/security/controls.py zizmor /path/to/tools/zizmor
python3 scripts/security/controls.py gitleaks /path/to/tools/gitleaks
python3 scripts/security/scan.py zizmor /path/to/tools/zizmor scripts/security/zizmor-baseline.json
python3 scripts/security/scan.py gitleaks /path/to/tools/gitleaks
```

The controls verify clean, finding and recovery exits in an isolated
synthetic checkout. The repository scan runs separately, so a new repository
finding reaches the scan step even when the controls pass. The Gitleaks fixture also
checks that an inline allow comment cannot suppress it. Unit tests cover
exception expiry, exact matching, digest failure and sanitized tool errors.

Three local uncached installations took 3.11, 3.57 and 3.76 seconds for
zizmor and 3.82, 3.32 and 2.46 seconds for Gitleaks. Scanning the full
checkout in clean, inert-finding and restored states took respectively 0.35,
0.27 and 0.26 seconds for zizmor, and 0.75, 0.71 and 0.70 seconds for
Gitleaks. The finding runs returned 10 and the other runs returned 0.
These local wall-clock observations include network in setup. They do not
include hosted-runner queue time.
