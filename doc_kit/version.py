"""The doc-kit version: the checkout's pyproject.toml, else the installed package, else the plugin manifest."""

import importlib.metadata
import json
import pathlib
import re
from typing import Optional

from . import paths

DIST_NAME = "doc-kit-studio"


def _read_pyproject_version(pyproject: pathlib.Path) -> Optional[str]:
    if not pyproject.is_file():
        return None
    in_project = False
    is_ours = False
    version: Optional[str] = None
    try:
        lines = pyproject.read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    for line in lines:
        st = line.strip()
        if st.startswith("["):
            in_project = st == "[project]"
            continue
        if in_project:
            if st == f'name = "{DIST_NAME}"':
                is_ours = True
            else:
                m = re.match(r'^version\s*=\s*"([^"]+)"', st)
                if m:
                    version = m.group(1)
    return version if (is_ours and version) else None


def _get_version() -> str:
    # Prefer the checkout's pyproject.toml over any globally installed package metadata.
    v = _read_pyproject_version(paths.REPO_ROOT / "pyproject.toml")
    if v:
        return v
    try:
        return importlib.metadata.version(DIST_NAME)
    except importlib.metadata.PackageNotFoundError:
        pass
    plugin_json = paths.REPO_ROOT / ".claude-plugin" / "plugin.json"
    if plugin_json.is_file():
        try:
            data = json.loads(plugin_json.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("version"), str) and data["version"]:
                return data["version"]
        except (OSError, json.JSONDecodeError):
            pass
    return "0.0.0+unknown"
