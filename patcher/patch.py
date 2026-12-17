#!/usr/bin/env python3
"""Data-driven patcher for decrypted Abode iOS IPAs.

Reads binary and Info.plist patch definitions from an external JSON manifest
(default: patches/abode-1.0.1.json), verifies original bytes before editing,
and repacks a clean sideloadable IPA.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import plistlib
import shutil
import struct
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Any


def parse_hex(value: str) -> int:
    return int(value, 16)


def encode_length_instruction(kind: str, new_len: int, base: int = 0) -> int:
    if kind == "sub_imm_x0_x8":
        imm = base - new_len
        if not (0 <= imm < 4096):
            raise ValueError(f"Length {new_len} out of range for sub_imm_x0_x8 (base={base})")
        # SUB X0, X8, #imm12
        return 0xD1000100 | (imm << 10)

    if kind == "movz_x0":
        if not (0 <= new_len < 65536):
            raise ValueError(f"Length {new_len} out of range for movz_x0")
        # MOVZ X0, #imm16
        return 0xD2800000 | (new_len << 5)

    if kind == "delta_from_x9":
        delta = new_len - base
        if delta == 0:
            # MOV X0, X9 (ORR X0, XZR, X9)
            return 0xAA0903E0
        if delta > 0:
            if delta >= 4096:
                raise ValueError(f"Delta {delta} out of range for ADD X0, X9, #imm")
            return 0x91000120 | (delta << 10)
        imm = -delta
        if imm >= 4096:
            raise ValueError(f"Delta {delta} out of range for SUB X0, X9, #imm")
        return 0xD1000120 | (imm << 10)

    raise ValueError(f"Unknown length patch kind: {kind}")


def apply_binary_patches(
    binary_path: Path,
    manifest: dict[str, Any],
    variables: dict[str, str],
    skip_binary_urls: bool,
) -> list[str]:
    data = bytearray(binary_path.read_bytes())
    sha256 = hashlib.sha256(data).hexdigest()
    expected_sha = manifest["app"].get("originalBinarySha256")
    if expected_sha and sha256 != expected_sha:
        print(
            f"[warn] Binary SHA-256 mismatch:\n"
            f"       got:      {sha256}\n"
            f"       expected: {expected_sha}",
            file=sys.stderr,
        )

    applied: list[str] = []

    for group in manifest.get("binaryPatches", []):
        if not group.get("enabledByDefault", True):
            continue
        for edit in group["edits"]:
            off = parse_hex(edit["offset"])
            orig_words = [parse_hex(w) for w in edit["originalWords"]]
            patch_words = [parse_hex(w) for w in edit["patchedWords"]]
            if len(orig_words) != len(patch_words):
                raise ValueError(f"Word count mismatch in {group['id']} at {edit['offset']}")
            for idx, (orig, repl) in enumerate(zip(orig_words, patch_words)):
                cur = struct.unpack_from("<I", data, off + idx * 4)[0]
                if cur != orig:
                    raise RuntimeError(
                        f"Byte mismatch in '{group['id']}' at {hex(off + idx * 4)}: "
                        f"found {hex(cur)}, expected {hex(orig)}"
                    )
                struct.pack_into("<I", data, off + idx * 4, repl)
        applied.append(f"binary:{group['id']} ({len(group['edits'])} edits)")

    if not skip_binary_urls:
        for sp in manifest.get("stringPatches", []):
            req = sp.get("requiresVar")
            if req and not variables.get(req):
                continue
            new_str = sp["template"].format(**variables)
            new_bytes = new_str.encode("ascii")
            slot_size = int(sp["slotSize"])
            if len(new_bytes) >= slot_size:
                raise ValueError(
                    f"String patch '{sp['id']}' value '{new_str}' is {len(new_bytes)} bytes "
                    f"(max {slot_size - 1} bytes for {slot_size}-byte slot). "
                    f"Use a shorter value or pass --skip-binary-urls."
                )

            slot_off = parse_hex(sp["slotOffset"])
            orig_bytes = sp["original"].encode("ascii")
            expected_slot = orig_bytes + b"\x00" * (slot_size - len(orig_bytes))
            actual_slot = bytes(data[slot_off : slot_off + slot_size])
            if actual_slot != expected_slot:
                raise RuntimeError(
                    f"String slot mismatch for '{sp['id']}' at {hex(slot_off)}: "
                    f"found {actual_slot!r}"
                )

            data[slot_off : slot_off + slot_size] = new_bytes + b"\x00" * (
                slot_size - len(new_bytes)
            )

            for lp in sp.get("lengthPatches", []):
                off = parse_hex(lp["offset"])
                orig_word = parse_hex(lp["originalWord"])
                cur_word = struct.unpack_from("<I", data, off)[0]
                if cur_word != orig_word:
                    raise RuntimeError(
                        f"Length instruction mismatch for '{sp['id']}' at {hex(off)}: "
                        f"found {hex(cur_word)}, expected {hex(orig_word)}"
                    )
                repl_word = encode_length_instruction(
                    lp["kind"], len(new_bytes), int(lp.get("base", 0))
                )
                struct.pack_into("<I", data, off, repl_word)

            applied.append(f"string:{sp['id']} -> {new_str}")

    binary_path.write_bytes(data)
    return applied


def apply_plist_patches(
    plist_path: Path,
    manifest: dict[str, Any],
    variables: dict[str, str],
) -> list[str]:
    with plist_path.open("rb") as f:
        plist = plistlib.load(f)

    cfg = manifest.get("plistPatches", {})
    applied: list[str] = []

    for key, template in cfg.get("set", {}).items():
        val = template.format(**variables)
        plist[key] = val
        applied.append(f"plist:{key}={val}")

    for item in cfg.get("conditionalSet", []):
        req = item.get("requiresVar")
        if req and not variables.get(req):
            continue
        val = item["value"].format(**variables)
        plist[item["key"]] = val
        applied.append(f"plist:{item['key']}={val}")

    for item in cfg.get("arrayReplace", []):
        req = item.get("requiresVar")
        if req and not variables.get(req):
            continue
        arr = plist.get(item["key"])
        idx = int(item["index"])
        if isinstance(arr, list) and 0 <= idx < len(arr):
            val = item["value"].format(**variables)
            arr[idx] = val
            applied.append(f"plist:{item['key']}[{idx}]={val}")

    ats = cfg.get("ats")
    if ats:
        plist["NSAppTransportSecurity"] = dict(ats)
        applied.append("plist:NSAppTransportSecurity")

    with plist_path.open("wb") as f:
        plistlib.dump(plist, f, fmt=plistlib.FMT_BINARY)

    return applied


def pack_ipa(
    payload_parent: Path,
    output_ipa: Path,
    exclude_suffixes: tuple[str, ...],
    exclude_names: set[str],
) -> None:
    payload_dir = payload_parent / "Payload"
    if not payload_dir.is_dir():
        raise FileNotFoundError(f"Payload/ directory not found in {payload_parent}")

    output_ipa.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output_ipa, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(payload_dir.rglob("*")):
            if path.name in exclude_names or path.name.endswith(exclude_suffixes):
                continue
            rel = path.relative_to(payload_parent)
            if path.is_dir():
                zf.writestr(f"{rel.as_posix()}/", b"")
            else:
                zf.write(path, rel.as_posix())


def main() -> int:
    script_dir = Path(__file__).resolve().parent
    default_manifest = script_dir / "patches" / "abode-1.0.1.json"

    parser = argparse.ArgumentParser(
        description="Patch a decrypted Abode IPA for a custom backend & sideloading."
    )
    parser.add_argument(
        "-i",
        "--input",
        required=True,
        type=Path,
        help="Input decrypted .ipa file or directory containing Payload/Abode.app",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=Path("Abode-Patched.ipa"),
        help="Output patched .ipa path (default: Abode-Patched.ipa)",
    )
    parser.add_argument(
        "--domain",
        required=True,
        help="Backend domain (e.g. abode.example.com)",
    )
    parser.add_argument(
        "--api-url",
        help="Override API_BASE_URL (default: https://<domain>)",
    )
    parser.add_argument(
        "--ws-url",
        help="Override API_WEBSOCKET_URL (default: wss://<domain>)",
    )
    parser.add_argument(
        "--web-url",
        help="Override WEB_URL (default: https://<domain>)",
    )
    parser.add_argument(
        "--team-id",
        default="",
        help="Optional Apple Team ID for Sideloadly APP_GROUP_IDENTIFIER (<TEAM_ID>.tech.look.abode.<TEAM_ID>)",
    )
    parser.add_argument(
        "--discord-invite",
        default="",
        help="Optional Discord invite code (max 12 chars) to replace the in-app Discord link",
    )
    parser.add_argument(
        "--manifest",
        type=Path,
        default=default_manifest,
        help=f"Path to external JSON patch manifest (default: {default_manifest})",
    )
    parser.add_argument(
        "--skip-binary-urls",
        action="store_true",
        help="Skip patching in-binary terms/privacy/discord URLs",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Verify all patches against the input without writing the output IPA",
    )

    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))

    domain = args.domain.strip().removeprefix("https://").removeprefix("http://").rstrip("/")
    variables = {
        "domain": domain,
        "api_base_url": (args.api_url or f"https://{domain}").rstrip("/"),
        "ws_url": (args.ws_url or f"wss://{domain}").rstrip("/"),
        "web_url": (args.web_url or f"https://{domain}").rstrip("/"),
        "team_id": args.team_id.strip(),
        "discord_invite": args.discord_invite.strip(),
    }

    with tempfile.TemporaryDirectory(prefix="abode-patcher-") as tmp:
        work_dir = Path(tmp)
        input_path: Path = args.input.resolve()

        if input_path.is_file():
            with zipfile.ZipFile(input_path, "r") as zf:
                zf.extractall(work_dir)
        elif input_path.is_dir():
            src_payload = (
                input_path if input_path.name == "Payload" else input_path / "Payload"
            )
            if not src_payload.is_dir():
                raise FileNotFoundError(f"Expected Payload/ inside {input_path}")
            shutil.copytree(src_payload, work_dir / "Payload", symlinks=True)
        else:
            raise FileNotFoundError(f"Input path does not exist: {input_path}")

        binary_path = work_dir / manifest["app"]["binaryPath"]
        plist_path = work_dir / manifest["app"]["infoPlistPath"]

        bin_applied = apply_binary_patches(
            binary_path, manifest, variables, args.skip_binary_urls
        )
        plist_applied = apply_plist_patches(plist_path, manifest, variables)

        for entry in bin_applied + plist_applied:
            print(f"  [ok] {entry}")

        if args.dry_run:
            print("Dry run succeeded (no output written).")
            return 0

        pack_ipa(
            work_dir,
            args.output.resolve(),
            tuple(manifest.get("zipExcludeSuffixes", [])),
            set(manifest.get("zipExcludeNames", [])),
        )
        size_mb = args.output.resolve().stat().st_size / (1024 * 1024)
        print(f"Built {args.output.resolve()} ({size_mb:.1f} MiB)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
