#!/usr/bin/env python3
import os
import pathlib
import unittest

REPO = pathlib.Path(__file__).resolve().parent.parent
os.environ["DOCKIT_BROWSER"] = str(REPO / "tests" / "no-browser-in-tests")


def read_repo_text(rel: str) -> str:
    return (REPO / rel).read_text(encoding="utf-8")


if __name__ == "__main__":
    unittest.main(verbosity=2)
