#!/usr/bin/env python3
"""Check a committed Git tree, including new paths. Never import or execute its files."""

import argparse
import json
import os
from pathlib import PurePosixPath
import re
import subprocess
import sys


DOCS = {".md", ".mdx", ".rst", ".adoc", ".txt"}
SOURCE = set(
    ".ts .mts .cts .tsx .js .mjs .cjs .jsx .rs .py .json .yaml .yml .html .swift "
    ".go .java .kt .cpp .cc .c .h .sh .toml .lock".split()
)
# Match distinctive parts of the retired implementations, including copied fixtures.
# Shared API names, model IDs and local model import paths are valid.
SIGNATURES = {
    "old chat instruction": rb"youareoperatinginsideatomicchat[.]followtheuser",
    "recursive Rust schema adapter": rb"normalize_function_schema\(some\(&?child\)",
    "recursive JS schema adapter": rb"normalizefunctionschema\(child\)",
    "old placement flags": rb"""if\(policy===['"]group['"]\)return\[['"]--offload-to-cpu""",
    "old abort detection": rb"ggml_unsupported_op_markers[.]every",
    "old backend filtering": rb"for\(constflagofflags\)\{if\(skip\)\{skip=false;?continue",
    "old sampler": rb"constguidance:record<string,unknown>=\{txt_cfg:request[.]cfgscale",
    "scratch LoRA directory": rb"""for\(constflagof\[['"]--lora-model-dir['"],['"]--hires-upscalers-dir""",
}
PUBLISHER = re.compile(rb"un[-_ ]?sloth")
REFERENCE = re.compile(
    rb"studio[/\\]backend[/\\]core[/\\]inference|sd_cpp_args[.]py|openai_codex_auth[.]py|un[-_ ]?sloth\s+studio"
)
MAX_BYTES = 16 * 1024 * 1024


def git(*args):
    return ["git", "--no-replace-objects", *args]


def resolve(revision):
    return (
        subprocess.check_output(
            git("rev-parse", "--verify", "--end-of-options", revision + "^{tree}")
        )
        .strip()
        .decode("ascii")
    )


def version(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", value):
        raise ValueError("expected an exact numeric version")
    return tuple(map(int, value.split(".")))


BASELINE = {"package.json", "README.md", "src-tauri/tauri.conf.json"}
REQUIRED = BASELINE | {
    "scripts/check_candidate.py",
    "scripts/test_check_candidate.py",
    ".github/workflows/release.yml",
    ".github/workflows/check-candidate.yml",
    "web-app/package.json",
    "yarn.lock",
    "src-tauri/src/core/server/chat_to_responses_shim.rs",
}
INSTALLERS = {"universal.dmg", "x64-setup.exe", "amd64.AppImage"}


def downloads(readme):
    links = re.findall(
        rb'href="https://github[.]com/AtomicBot-ai/Atomic-Chat/releases/download/v([0-9.]+)/Atomic[.]Chat_\1_([^"]+)"',
        readme,
    )
    versions = {version(v.decode("ascii")) for v, _ in links}
    if (
        len(links) != 3
        or len(versions) != 1
        or {asset.decode("ascii") for _, asset in links} != INSTALLERS
    ):
        raise ValueError("README.md needs three matching desktop release badges")
    return versions.pop()


def check_versions(files, base):
    config = json.loads(files["package.json"])["atomicCore"]
    if config.get("repo") != "AtomicBot-ai/atomic-chat-core" or "baseUrl" in config:
        yield "package.json", "unexpected Core source"
    pin = config["version"]
    core_floor = (0, 26, 6)
    app_floor = link_floor = (2, 7, 2)
    if base:
        core_floor = max(
            core_floor, version(json.loads(base["package.json"])["atomicCore"]["version"])
        )
        app_floor = max(
            app_floor, version(json.loads(base["src-tauri/tauri.conf.json"])["version"])
        )
        link_floor = max(link_floor, downloads(base["README.md"]))
    if version(pin) < core_floor:
        yield "package.json", "Core version rollback"
    web = json.loads(files["web-app/package.json"])
    if web["dependencies"].get("@atomic-chat/core") != pin:
        yield "web-app/package.json", "web and desktop Core versions differ"
    lock = files["yarn.lock"].decode("utf-8")
    pins = set(re.findall(r'@atomic-chat/core@npm:([^"\s,]+)', lock))
    if (
        pins != {pin}
        or f'resolution: "@atomic-chat/core@npm:{pin}"' not in lock
        or f'"@atomic-chat/core": "npm:{pin}"' not in lock
    ):
        yield "yarn.lock", "Core resolution must match the pinned release"
    release = version(json.loads(files["src-tauri/tauri.conf.json"])["version"])
    if release < app_floor or release != version(web["version"]):
        yield "src-tauri/tauri.conf.json", "app version rollback or web version mismatch"
    if downloads(files["README.md"]) < link_floor:
        yield "README.md", "desktop installer rollback"


def findings(path, body):
    lower = body.lower()
    if PurePosixPath(path).suffix.lower() in DOCS:
        if PUBLISHER.search(lower) or b"studio (pr #9891)" in lower:
            yield "review documentation reference"
    if REFERENCE.search(lower):
        yield "review previous source reference"
    if re.search(rb"(?m)^<{7} ", body) and re.search(rb"(?m)^>{7} ", body):
        yield "unresolved conflict"
    compact = b"".join(lower.split())
    for rule, pattern in SIGNATURES.items():
        if re.search(pattern, compact):
            yield rule


def check(tree, base):
    errors = []
    files = {}
    records = subprocess.check_output(git("ls-tree", "-r", "-z", tree))
    with subprocess.Popen(
        git("cat-file", "--batch"), stdin=subprocess.PIPE, stdout=subprocess.PIPE
    ) as reader:
        for record in records.split(b"\0"):
            if not record:
                continue
            meta, name = record.split(b"\t", 1)
            mode, kind, oid = meta.split()
            path = os.fsdecode(name)
            if name.lower().startswith(b"docs/") and PUBLISHER.search(name.lower()):
                errors.append((path, "review documentation path"))
            if path.endswith("tauri-plugin-atomic-diffusion/src/args.rs"):
                errors.append((path, "retired diffusion plugin"))
            if kind != b"blob" or mode == b"120000":
                continue
            if PurePosixPath(path).suffix.lower() not in DOCS | SOURCE:
                continue
            reader.stdin.write(oid + b"\n")
            reader.stdin.flush()
            header = reader.stdout.readline().split()
            if len(header) != 3 or header[:2] != [oid, b"blob"]:
                raise ValueError("cannot read Git blob")
            size = int(header[2])
            if size > MAX_BYTES:
                reader.kill()
                raise ValueError(f"source larger than 16 MiB requires review: {path!r}")
            body = reader.stdout.read(size)
            if len(body) != size or reader.stdout.read(1) != b"\n":
                raise ValueError("truncated Git blob")
            if path in REQUIRED:
                files[path] = body
            errors.extend((path, reason) for reason in findings(path, body))
        reader.stdin.close()
        if reader.wait():
            raise ValueError("git cat-file failed")
    missing = REQUIRED - files.keys()
    errors.extend((p, "required file missing or symlinked") for p in sorted(missing))
    if not missing:
        errors.extend(check_versions(files, base))
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revision", nargs="?", default="HEAD")
    parser.add_argument("--base", help="reject regressions relative to this Git revision")
    args = parser.parse_args()
    try:
        tree = resolve(args.revision)
        baseline = {}
        if args.base:
            base = resolve(args.base)
            for path in BASELINE:
                baseline[path] = subprocess.check_output(git("cat-file", "blob", f"{base}:{path}"))
        errors = check(tree, baseline)
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        subprocess.SubprocessError,
    ) as exc:
        print(f"Candidate inspection failed: {ascii(str(exc))}", file=sys.stderr)
        return 2
    for path, reason in errors[:40]:
        print(f"Review {ascii(path)}: {reason}")
    print(f"Candidate tree {tree}: {len(errors)} finding(s)")
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
