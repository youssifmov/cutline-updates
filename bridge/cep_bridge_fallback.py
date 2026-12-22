"""
In-extension fallback wrapper that locates and delegates to the main cep_bridge.py.
"""

from __future__ import annotations

import json
from pathlib import Path
import sys


def _find_project_root() -> Path:
    here = Path(__file__).resolve()
    ext_dir = here.parent.parent
    cfg = ext_dir / "bridge_config.json"
    candidates = []
    if cfg.is_file():
        try:
            data = json.loads(cfg.read_text(encoding="utf-8"))
            if data.get("projectRoot"):
                candidates.append(Path(data["projectRoot"]))
        except Exception:
            pass
    candidates.extend([
        ext_dir,
        ext_dir.parent,
    ])
    for cand in candidates:
        if (cand / "cep_bridge.py").is_file() or (cand / "cep_bridge.pyc").is_file():
            return cand
    raise FileNotFoundError("Could not locate cep_bridge.py from fallback wrapper.")


root = _find_project_root()
if str(root) not in sys.path:
    sys.path.insert(0, str(root))

from cep_bridge import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
