"""Python package entry point for pip / pipx / uv tool install."""

import importlib.machinery
import importlib.util
import pathlib


def main() -> None:
    script = pathlib.Path(__file__).resolve().parent / "scripts" / "dockit"
    loader = importlib.machinery.SourceFileLoader("dockit_cli", str(script))
    spec = importlib.util.spec_from_loader("dockit_cli", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    mod.main()
