"""Check Git publication candidates and index blobs; report names, never matched secrets."""
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
RULES = {
    "private key": rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----",
    "provider credential": rb"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,}|sk-[A-Za-z0-9_-]{24,}|npm_[A-Za-z0-9]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b",
    "URL with credentials": rb"https?://[^/\s:@]+:[^/\s@]+@",
    "registry token": rb"(?im)^\s*(?://[^\s]+:)?_authToken\s*=\s*[^$\s][^\s]{12,}",
    "absolute home path": rb"(?i)(?:/Users/|/home/|[A-Z]:[\\/]Users[\\/])[A-Za-z0-9._-]+[\\/]",
}
PATTERNS = {name: re.compile(pattern) for name, pattern in RULES.items()}


def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args])


def names(*args):
    return [os.fsdecode(raw) for raw in git("ls-files", "-z", *args).split(b"\0") if raw]


def inspect(name, data, findings):
    if b"\0" in data:
        findings.add((name, "binary file in source"))
    for reason, pattern in PATTERNS.items():
        if pattern.search(data):
            findings.add((name, reason))


def main():
    findings = {(name, "tracked despite ignore rules") for name in names("--cached", "--ignored", "--exclude-standard")}
    candidates = set(names("--cached", "--others", "--exclude-standard"))
    for name in candidates:
        path = ROOT / name
        if path.is_symlink():
            findings.add((name, "review symbolic link"))
        elif path.is_file():
            inspect(name, path.read_bytes(), findings)
    # A staged secret may already have been removed from the working copy.
    for entry in git("ls-files", "--stage", "-z").split(b"\0"):
        if entry:
            header, raw_name = entry.split(b"\t", 1)
            mode, oid, _ = header.split()
            name = os.fsdecode(raw_name)
            if mode not in (b"100644", b"100755"):
                findings.add((name, "non-regular index entry"))
            else:
                inspect(name, git("cat-file", "blob", oid.decode()), findings)
    for name, reason in sorted(findings):
        print(f"{reason}: {name}", file=sys.stderr)
    if findings:
        return 1
    print(f"Checked {len(candidates)} source paths and their staged versions.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
