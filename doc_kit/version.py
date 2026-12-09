import importlib.metadata
import json
import pathlib
import re
from typing import Iterable, Iterator, Optional

from . import paths

DIST_NAME = "doc-kit-studio"
PYPROJECT_VERSION_LINE = re.compile(r'^version\s*=\s*"([^"]+)"')
UNKNOWN_VERSION = "0.0.0+unknown"


def _stripped_lines_of_project_table(lines: Iterable[str]) -> Iterator[str]:
    inside_project_table = False
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("["):
            inside_project_table = stripped == "[project]"
            continue
        if inside_project_table:
            yield stripped


def _read_pyproject_version(pyproject: pathlib.Path) -> Optional[str]:
    if not pyproject.is_file():
        return None
    try:
        lines = pyproject.read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    project_lines = list(_stripped_lines_of_project_table(lines))
    names_this_distribution = f'name = "{DIST_NAME}"' in project_lines
    version_matches = [match for match in map(PYPROJECT_VERSION_LINE.match, project_lines) if match]
    if not names_this_distribution or not version_matches:
        return None
    return version_matches[-1].group(1)


def _read_plugin_manifest_version(plugin_json: pathlib.Path) -> Optional[str]:
    if not plugin_json.is_file():
        return None
    try:
        data = json.loads(plugin_json.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if isinstance(data, dict) and isinstance(data.get("version"), str) and data["version"]:
        return data["version"]
    return None


def _installed_package_version() -> Optional[str]:
    try:
        return importlib.metadata.version(DIST_NAME)
    except importlib.metadata.PackageNotFoundError:
        return None


def _get_version() -> str:
    checkout_version = _read_pyproject_version(paths.REPO_ROOT / "pyproject.toml")
    if checkout_version:
        return checkout_version
    installed_version = _installed_package_version()
    if installed_version is not None:
        return installed_version
    return _read_plugin_manifest_version(paths.REPO_ROOT / ".claude-plugin" / "plugin.json") or UNKNOWN_VERSION
