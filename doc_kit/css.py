"""kit.css: the zero-dependency minifier, loading the bundled stylesheet, and the WCAG AA contrast audit."""

import re
import sys
from typing import Dict, List, Optional, Tuple

from . import paths


# ---------------------------------------------------------------------------
# Zero-Dependency CSS Minifier
# ---------------------------------------------------------------------------
def minify_css(css: str) -> str:
    # Comments go first, but only outside strings: content:"/* x */" is a string, not a comment
    out = re.sub(r"""("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|/\*[\s\S]*?\*/""", lambda m: m.group(1) or "", css)
    tokens = []
    i, n = 0, len(out)
    while i < n:
        ch = out[i]
        if ch in ('"', "'"):
            j = i + 1
            while j < n and out[j] != ch:
                j += 2 if out[j] == "\\" else 1
            tokens.append(out[i : j + 1])
            i = j + 1
        else:
            j = i
            while j < n and out[j] not in ('"', "'"):
                j += 1
            seg = out[i:j]
            seg = re.sub(r"\s+", " ", seg)
            seg = re.sub(r"\s*([{};,>~])\s*", r"\1", seg)
            seg = re.sub(r":\s+", ":", seg)
            seg = re.sub(r"(?<!:)\b(and|or|not)\(", r"\1 (", seg)
            seg = re.sub(r";}", "}", seg)
            tokens.append(seg)
            i = j
    return "".join(tokens).strip()


def load_kit_css() -> str:
    if paths.KIT_CSS_PATH.exists():
        return paths.KIT_CSS_PATH.read_text(encoding="utf-8").strip()
    if paths.SRC_CSS_PATH.exists():
        return minify_css(paths.SRC_CSS_PATH.read_text(encoding="utf-8"))
    sys.exit("dockit: kit.css not found")


# ---------------------------------------------------------------------------
# Mathematical WCAG 2.1 Contrast Verification (Dark + Light Themes)
# ---------------------------------------------------------------------------
def _hex_to_rgb(hx: str) -> Optional[Tuple[float, float, float]]:
    hx = hx.strip().lstrip("#")
    if len(hx) == 3:
        hx = "".join(c * 2 for c in hx)
    if len(hx) != 6 or not re.fullmatch(r"[0-9a-fA-F]{6}", hx):
        return None
    return (int(hx[0:2], 16) / 255.0, int(hx[2:4], 16) / 255.0, int(hx[4:6], 16) / 255.0)


def relative_luminance(hx: str) -> Optional[float]:
    rgb = _hex_to_rgb(hx)
    if rgb is None:
        return None
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def contrast_ratio(fg_hex: str, bg_hex: str) -> Optional[float]:
    l1 = relative_luminance(fg_hex)
    l2 = relative_luminance(bg_hex)
    if l1 is None or l2 is None:
        return None
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def _audit_token_map(label: str, tokens: Dict[str, str]) -> List[str]:
    errors: List[str] = []
    surfaces = [k for k in ("--bg-canvas", "--bg-surface", "--bg-elevated", "--bg-subtle") if k in tokens]
    inks = [k for k in ("--ink-primary", "--ink-body", "--ink-secondary", "--ink-muted", "--accent", "--status-analogy") if k in tokens]
    for ink in inks:
        for bg in surfaces:
            if ink in ("--accent", "--status-analogy") and bg == "--bg-subtle":
                continue
            cr = contrast_ratio(tokens[ink], tokens[bg])
            if cr is not None and cr < 4.5:
                errors.append(f"WCAG AA contrast failure [{label}]: {ink} ({tokens[ink]}) on {bg} ({tokens[bg]}) = {cr:.2f}:1 (< 4.5:1)")
    if "--accent-ink" in tokens and "--accent" in tokens:
        cr = contrast_ratio(tokens["--accent-ink"], tokens["--accent"])
        if cr is not None and cr < 4.5:
            errors.append(f"WCAG AA contrast failure [{label}]: --accent-ink on --accent = {cr:.2f}:1 (< 4.5:1)")
    return errors


def audit_wcag_css(css: str) -> List[str]:
    """Verify WCAG AA (>= 4.5:1) on both :root (dark) and :root[data-theme="light"]."""
    no_print = re.sub(r"@media\s+print\s*\{[\s\S]*\}\s*$", "", css)
    errors: List[str] = []

    dark_m = re.search(r":root\s*\{([^}]+)\}", no_print)
    if dark_m:
        dark_tokens = dict(re.findall(r"(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b", dark_m.group(1)))
        errors.extend(_audit_token_map("dark", dark_tokens))

    light_m = re.search(r':root\[data-theme=["\']?light["\']?\]\s*\{([^}]+)\}', no_print)
    if light_m:
        light_tokens = dict(re.findall(r"(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b", light_m.group(1)))
        errors.extend(_audit_token_map("light", light_tokens))

    return errors
