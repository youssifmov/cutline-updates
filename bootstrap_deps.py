"""
CutLine First-Run Auto-Bootstrapper.

Checks and initializes required Python dependencies (numpy, faster-whisper)
inside the configured CutLine storage directory (off C: on Windows, ~/Library/Application Support/CutLine on macOS).

Usage:
    python bootstrap_deps.py --check --data-dir <dir>
    python bootstrap_deps.py --install --data-dir <dir>
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys


def _progress(pct: int, msg: str) -> None:
    print(f"PROGRESS: {pct}|{msg}", file=sys.stderr, flush=True)


def _prepare_dirs(base_dir: str) -> dict[str, str]:
    root = os.path.abspath(base_dir)
    paths = {
        "root": root,
        "pip": os.path.join(root, "pip_cache"),
        "tmp": os.path.join(root, "tmp"),
    }
    for p in paths.values():
        os.makedirs(p, exist_ok=True)
    os.environ["PIP_CACHE_DIR"] = paths["pip"]
    os.environ["TEMP"] = paths["tmp"]
    os.environ["TMP"] = paths["tmp"]
    os.environ["TMPDIR"] = paths["tmp"]
    return paths


def _check_state() -> list[str]:
    req_specs = [
        ("numpy", "numpy"),
        ("faster_whisper", "faster-whisper"),
    ]
    missing_pkgs: list[str] = []
    for mod_name, pip_name in req_specs:
        if importlib.util.find_spec(mod_name) is None:
            missing_pkgs.append(pip_name)
    return missing_pkgs


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--data-dir", required=True)
    args = parser.parse_args()

    try:
        dirs = _prepare_dirs(args.data_dir)
        missing_pkgs = _check_state()

        if args.check or not missing_pkgs:
            print(json.dumps({
                "ok": True,
                "ready": not missing_pkgs,
                "missingPackages": missing_pkgs,
                "missingModel": False,
                "modelDir": dirs["root"],
            }))
            return 0

        if missing_pkgs:
            _progress(35, "Installing required packages (" + ", ".join(missing_pkgs) + ")...")
            cmd = [
                sys.executable, "-m", "pip", "install",
                "--cache-dir", dirs["pip"],
                "--quiet",
            ] + missing_pkgs
            subprocess.check_call(cmd, env=os.environ.copy())

        _progress(100, "CutLine dependencies ready.")
        print(json.dumps({
            "ok": True,
            "ready": True,
            "missingPackages": [],
            "missingModel": False,
            "modelDir": dirs["root"],
        }))
        return 0
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)[:300]}))
        return 1


if __name__ == "__main__":
    sys.exit(main())
