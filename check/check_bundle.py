#!/usr/bin/env python3
"""Fail if the word "Bulwark" is left in the built webmail outside the allowlist.

Usage:
    python3 check/check_bundle.py DIR [DIR ...]
        --allowed check/allowed-strings.txt
        --locales <rebranded checkout>/locales --keep-keys rebrand/keep-keys.txt
        [--report FILE] [--summary FILE]

Scans every text file under the DIRs (the image's .next/static, .next/server
and public) for "Bulwark" (case-sensitive: lowercase "bulwark..." is host
names, ids and storage keys, never shown as text). An occurrence is allowed
when it is:
  * inside a URL (http:// or https://);
  * inside an exact string from --allowed (lines starting "re:" are regular
    expressions, "skip:" a glob of file paths not to scan);
  * inside a text that rebrand.py kept on purpose (keep-keys), in any of the
    escaped forms a bundler writes it in.
Everything else is listed and the exit code is 1. Python 3.8+, standard library.
"""
import argparse
import fnmatch
import html
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

WORD = "Bulwark"
BINARY = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".avif", ".woff", ".woff2",
          ".ttf", ".otf", ".eot", ".wasm", ".gz", ".br", ".zip", ".mp3", ".mp4", ".pdf"}
K = 16  # chars after "Bulwark" used to index needles


def load_allowed(path):
    exact, regexes, skips = [], [], []
    for n, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if line.startswith("re:"):
            regexes.append((re.compile(line[3:]), f"{path}:{n}"))
        elif line.startswith("skip:"):
            skips.append(line[5:].strip())
        else:
            if WORD not in line:
                sys.exit(f"{path}:{n}: an allowed string must contain '{WORD}': {line!r}")
            exact.append((line, f"{path}:{n}"))
    return exact, regexes, skips


def flat(node, prefix=""):
    if isinstance(node, dict):
        for k, v in node.items():
            yield from flat(v, f"{prefix}.{k}" if prefix else k)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from flat(v, f"{prefix}[{i}]")
    elif isinstance(node, str):
        yield prefix, node


def variants(text):
    """The forms a text can take in a JS/JSON/HTML bundle."""
    out = {text, html.escape(text, quote=True), html.escape(text, quote=False)}
    for ascii_only in (False, True):
        j = json.dumps(text, ensure_ascii=ascii_only)[1:-1]
        out.add(j)
        # webpack's JSON.parse('...') form, and a JSON string inside a JSON string
        out.add(j.replace("\\", "\\\\").replace("'", "\\'"))
        out.add(j.replace("\\", "\\\\").replace('"', '\\"'))
    return {v for v in out if WORD in v}


def kept_texts(locales, keep_keys_file):
    keep = set()
    for line in Path(keep_keys_file).read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            keep.add(line)
    texts = set()
    for f in sorted(Path(locales).glob("*/*.json")):
        for key, value in flat(json.loads(f.read_bytes().decode("utf-8"))):
            if key in keep and WORD in value:
                texts.add(value)
    return texts


class Needles:
    """Exact strings containing WORD, indexed by the text from WORD on."""

    def __init__(self):
        self.index = defaultdict(list)  # (length, key) -> [(needle, offset, source)]

    def add(self, needle, source):
        start = 0
        while True:
            o = needle.find(WORD, start)
            if o < 0:
                break
            key = needle[o:o + K]
            self.index[(len(key), key)].append((needle, o, source))
            start = o + 1

    def match(self, text, pos):
        for length in range(len(WORD), K + 1):
            key = text[pos:pos + length]
            if len(key) < length:
                break
            for needle, o, source in self.index.get((length, key), ()):
                s = pos - o
                if s >= 0 and text.startswith(needle, s):
                    return source
        return None


URL_CHARS = re.compile(r"[^\s\"'`<>()\[\]{},\\]")


def in_url(text, pos):
    s = pos
    while s > 0 and URL_CHARS.match(text[s - 1]):
        s -= 1
    return re.match(r"https?://", text[s:pos]) is not None


def main():
    here = Path(__file__).resolve().parent
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("dirs", nargs="+", type=Path)
    ap.add_argument("--allowed", type=Path, default=here / "allowed-strings.txt")
    ap.add_argument("--locales", type=Path, required=True)
    ap.add_argument("--keep-keys", type=Path, default=here.parent / "rebrand" / "keep-keys.txt")
    ap.add_argument("--report", type=Path)
    ap.add_argument("--summary", type=Path)
    args = ap.parse_args()

    exact, regexes, skips = load_allowed(args.allowed)
    needles = Needles()
    for s, src in exact:
        needles.add(s, src)
    for t in kept_texts(args.locales, args.keep_keys):
        for v in variants(t):
            needles.add(v, "keep-keys")

    used = defaultdict(int)
    findings = defaultdict(list)  # context -> [file]
    scanned = total = 0
    for root in args.dirs:
        for f in sorted(p for p in root.rglob("*") if p.is_file()):
            rel = f.relative_to(root.parent).as_posix()
            if f.suffix.lower() in BINARY or any(fnmatch.fnmatch(rel, g) for g in skips):
                continue
            text = f.read_bytes().decode("utf-8", errors="replace")
            scanned += 1
            if WORD not in text:
                continue
            covered = []
            for rx, src in regexes:
                for m in rx.finditer(text):
                    covered.append((m.start(), m.end(), src))
            pos = text.find(WORD)
            while pos >= 0:
                total += 1
                src = None
                if in_url(text, pos):
                    src = "url"
                if src is None:
                    src = next((s for a, b, s in covered if a <= pos and pos + len(WORD) <= b), None)
                if src is None:
                    src = needles.match(text, pos)
                if src:
                    used[src] += 1
                else:
                    ctx = text[max(0, pos - 70):pos + 70].replace("\n", "\\n")
                    findings[ctx].append(rel)
                pos = text.find(WORD, pos + 1)

    lines = [f"Scanned {scanned} files, {total} occurrences of '{WORD}'.",
             f"Allowed: {sum(used.values())} (urls {used.get('url', 0)}, keep-keys {used.get('keep-keys', 0)}, "
             f"allowed-strings {sum(v for k, v in used.items() if k not in ('url', 'keep-keys'))}).",
             f"Not allowed: {sum(len(v) for v in findings.values())} occurrences in {len(findings)} distinct places."]
    unused = [src for _, src in exact + [(None, s) for _, s in regexes] if not used.get(src)]
    report = list(lines)
    if unused:
        report.append("Allowlist entries matched nothing (stale?): " + ", ".join(unused))
    for ctx, files in sorted(findings.items(), key=lambda kv: kv[1][0]):
        uniq = sorted(set(files))
        report.append(f"\n--- {len(files)}x in {', '.join(uniq[:3])}{' ...' if len(uniq) > 3 else ''}\n{ctx}")
    print("\n".join(report))
    if args.report:
        args.report.write_text("\n".join(report) + "\n", encoding="utf-8")
    if args.summary:
        with args.summary.open("a", encoding="utf-8") as fh:
            fh.write(f"### \"{WORD}\" left in the built bundle\n\n" + "\n\n".join(lines) + "\n\n")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
