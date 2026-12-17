#!/usr/bin/env python3
"""Replace the product name "Bulwark" with ours in Bulwark's UI text files.

Usage:
    python3 rebrand/rebrand.py <bulwark checkout> [--name "Sylli Mail"]
        [--keep-keys rebrand/keep-keys.txt] [--aliases rebrand/aliases.json]
        [--summary FILE] [--dry-run]

What it changes, and nothing else:
  * files: <checkout>/locales/<locale>/common.json and plain.json
  * only JSON string values, never keys
  * "Bulwark Webmail", "Bulwark Mail" and "Bulwark" -> NAME (so never
    "NAME Mail"); an inflection stays attached ("Bulwarku" -> "Sylli Mailu")
  * per-locale other spellings from aliases.json
  * not: URLs, lowercase "bulwark..." (host names, image names, ids), and
    the texts whose keys are in keep-keys.txt (Bulwark's own apps)

It fails (exit 1) when it finds no "Bulwark" at all (upstream changed its
layout), when a changed text would read "NAME Mail", or when a text outside
keep-keys still contains "Bulwark" afterwards. Python 3.8+, standard library.
"""
import argparse
import json
import re
import sys
from pathlib import Path

LOCALE_FILES = ("common.json", "plain.json")
WORD = "Bulwark"
# "Bulwark", optionally followed by " Webmail" / " Mail" (one product name),
# not part of an ASCII identifier ("SUPPORTED_Bulwark", "x-Bulwark"). A hyphen
# after a non-ASCII letter is fine: Hebrew writes prefixes as "ב-Bulwark".
NAME_RE = re.compile(r"(?<![A-Za-z0-9_])(?<![A-Za-z0-9_]-)Bulwark(?:[  ](?:Webmail|Mail))?")
URL_RE = re.compile(r"https?://[^\s\"'<>)\]]+")


def load_keep_keys(path):
    keys = []
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            keys.append(line)
    return set(keys)


def walk(node, prefix=""):
    """Yield (dotted key, container, index) for every string value."""
    if isinstance(node, dict):
        for k, v in node.items():
            path = f"{prefix}.{k}" if prefix else k
            if isinstance(v, str):
                yield path, node, k
            else:
                yield from walk(v, path)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            path = f"{prefix}[{i}]"
            if isinstance(v, str):
                yield path, node, i
            else:
                yield from walk(v, path)


def replace_text(text, name, aliases):
    """Return (new text, number of replacements)."""
    count = 0
    for old, new in aliases.items():
        n = text.count(old)
        if n:
            text = text.replace(old, new)
            count += n
    # Leave URLs alone: replace only in the parts between them.
    out, last = [], 0
    for m in URL_RE.finditer(text):
        part, n = NAME_RE.subn(name, text[last:m.start()])
        out.append(part)
        out.append(m.group(0))
        count += n
        last = m.end()
    part, n = NAME_RE.subn(name, text[last:])
    out.append(part)
    count += n
    return "".join(out), count


STRING_RE = re.compile(r'"(?:[^"\\]|\\.)*"', re.DOTALL)


def rewrite_values(raw, changes):
    """Replace the string values at the dotted keys in `changes` inside the raw
    JSON text, leaving every other byte as it was (layout, escapes, newlines).
    Returns (new text, number of values replaced)."""
    out, stack, i, done = [], [], 0, 0
    n = len(raw)
    while i < n:
        c = raw[i]
        if c == '"':
            m = STRING_RE.match(raw, i)
            token = m.group(0)
            top = stack[-1] if stack else None
            if top is not None and top["t"] == "obj" and top["want"] == "key":
                top["key"] = json.loads(token)
                out.append(token)
            else:
                path = "".join(
                    (("." if j else "") + f["key"]) if f["t"] == "obj" else f"[{f['idx']}]"
                    for j, f in enumerate(stack))
                if path in changes:
                    token = json.dumps(changes[path], ensure_ascii=False)
                    done += 1
                out.append(token)
            i = m.end()
            continue
        if c == "{":
            stack.append({"t": "obj", "want": "key", "key": None})
        elif c == "[":
            stack.append({"t": "arr", "idx": 0})
        elif c in "}]":
            stack.pop()
        elif c == ":":
            stack[-1]["want"] = "value"
        elif c == ",":
            if stack[-1]["t"] == "obj":
                stack[-1]["want"] = "key"
            else:
                stack[-1]["idx"] += 1
        out.append(c)
        i += 1
    return "".join(out), done


def main():
    here = Path(__file__).resolve().parent
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("checkout", type=Path)
    ap.add_argument("--name", default="Sylli Mail")
    ap.add_argument("--keep-keys", type=Path, default=here / "keep-keys.txt")
    ap.add_argument("--aliases", type=Path, default=here / "aliases.json")
    ap.add_argument("--summary", type=Path, help="append a Markdown summary here")
    ap.add_argument("--dry-run", action="store_true", help="count, don't write")
    args = ap.parse_args()

    name = args.name
    keep = load_keep_keys(args.keep_keys)
    all_aliases = {k: v for k, v in json.loads(args.aliases.read_text(encoding="utf-8")).items()
                   if not k.startswith("_")}
    doubled = re.compile(re.escape(name) + r"[\s \-]*(?:Web)?mail", re.IGNORECASE)

    files = sorted(p for p in (args.checkout / "locales").glob("*/*.json")
                   if p.name in LOCALE_FILES)
    if not files:
        print(f"ERROR: no locales/*/common.json under {args.checkout}", file=sys.stderr)
        return 1

    errors, rows = [], []
    seen_keep, total_found = set(), 0
    for path in files:
        locale = path.parent.name
        raw = path.read_bytes().decode("utf-8")  # bytes: keep "\r" as they are
        data = json.loads(raw)
        aliases = all_aliases.get(locale, {})
        changed = kept = replaced = 0
        changes = {}
        for key, container, idx in list(walk(data)):
            value = container[idx]
            has_name = WORD in value or any(a in value for a in aliases)
            if not has_name:
                continue
            total_found += 1
            if key in keep:
                seen_keep.add(key)
                kept += 1
                continue
            new, n = replace_text(value, name, aliases)
            if WORD in new:
                errors.append(f"{locale}/{path.name} {key}: still has '{WORD}': {new!r}")
            if doubled.search(new) and not doubled.search(value):
                errors.append(f"{locale}/{path.name} {key}: would read {doubled.search(new).group(0)!r}: {new!r}")
            if new != value:
                container[idx] = new
                changes[key] = new
                changed += 1
                replaced += n
        if changes:
            out, done = rewrite_values(raw, changes)
            # The rewritten text must parse to exactly the changed data.
            if done != len(changes) or json.loads(out) != data:
                errors.append(f"{locale}/{path.name}: in-place rewrite did not match ({done}/{len(changes)})")
            elif not args.dry_run:
                path.write_bytes(out.encode("utf-8"))
        rows.append((f"{locale}/{path.name}", changed, replaced, kept))

    # Report.
    lines = [f"| File | Texts changed | Names replaced | Texts kept (keep-keys) |",
             "|---|---:|---:|---:|"]
    for f, changed, replaced, kept in rows:
        if changed or kept:
            lines.append(f"| {f} | {changed} | {replaced} | {kept} |")
    tot_c = sum(r[1] for r in rows)
    tot_r = sum(r[2] for r in rows)
    tot_k = sum(r[3] for r in rows)
    lines.append(f"| **total** | **{tot_c}** | **{tot_r}** | **{tot_k}** |")
    print("\n".join(lines))

    warnings = [f"keep-key not found with '{WORD}' in any locale file: {k}"
                for k in sorted(keep - seen_keep)]
    for w in warnings:
        print("WARNING:", w)
    if total_found == 0:
        errors.append(f"no '{WORD}' found in any locale file: upstream layout changed?")
    for e in errors:
        print("ERROR:", e, file=sys.stderr)

    if args.summary:
        with args.summary.open("a", encoding="utf-8") as fh:
            fh.write(f"### Rebrand: \"{WORD}\" -> \"{name}\"\n\n" + "\n".join(lines) + "\n\n")
            for w in warnings:
                fh.write(f"- warning: {w}\n")
            for e in errors:
                fh.write(f"- **error:** {e}\n")
            fh.write("\n")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
