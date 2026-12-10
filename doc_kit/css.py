import colorsys
import math
import re
import sys
from typing import Dict, List, Optional, Tuple

from . import paths

_CSS_STRING_OR_COMMENT = re.compile(r"""("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|/\*[\s\S]*?\*/""")
_CSS_QUOTES = ('"', "'")


def _strip_comments_outside_strings(css: str) -> str:
    return _CSS_STRING_OR_COMMENT.sub(lambda match: match.group(1) or "", css)


def _end_of_quoted_string(css: str, opening_quote_index: int) -> int:
    quote = css[opening_quote_index]
    index = opening_quote_index + 1
    while index < len(css) and css[index] != quote:
        index += 2 if css[index] == "\\" else 1
    return index + 1


def _end_of_unquoted_run(css: str, start: int) -> int:
    index = start
    while index < len(css) and css[index] not in _CSS_QUOTES:
        index += 1
    return index


def _minify_unquoted_run(segment: str) -> str:
    segment = re.sub(r"\s+", " ", segment)
    segment = re.sub(r"\s*([{};,>~])\s*", r"\1", segment)
    segment = re.sub(r":\s+", ":", segment)
    segment = re.sub(r"(?<!:)\b(and|or|not)\(", r"\1 (", segment)
    return re.sub(r";}", "}", segment)


def minify_css(css: str) -> str:
    without_comments = _strip_comments_outside_strings(css)
    tokens = []
    index = 0
    while index < len(without_comments):
        if without_comments[index] in _CSS_QUOTES:
            end = _end_of_quoted_string(without_comments, index)
            tokens.append(without_comments[index:end])
        else:
            end = _end_of_unquoted_run(without_comments, index)
            tokens.append(_minify_unquoted_run(without_comments[index:end]))
        index = end
    return "".join(tokens).strip()


def load_kit_css() -> str:
    if paths.KIT_CSS_PATH.exists():
        return paths.KIT_CSS_PATH.read_text(encoding="utf-8").strip()
    if paths.SRC_CSS_PATH.exists():
        return minify_css(paths.SRC_CSS_PATH.read_text(encoding="utf-8"))
    sys.exit("dockit: kit.css not found")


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


WCAG_AA_MINIMUM_CONTRAST = 4.5
WCAG_AAA_MINIMUM_CONTRAST = 7.0
_SURFACES = ("--bg-canvas", "--bg-surface", "--bg-elevated", "--bg-subtle")
_SURFACES_UNDER_ACCENT_INKS = ("--bg-canvas", "--bg-surface", "--bg-elevated")
_INKS = ("--ink-primary", "--ink-body", "--ink-secondary", "--ink-muted")
_ACCENT_INKS = ("--accent", "--accent-hover", "--status-info", "--status-warn", "--status-danger", "--status-ok", "--status-analogy")
_REQUIRED_TOKENS = _SURFACES + _INKS + _ACCENT_INKS + ("--accent-ink",)
_AUDITED_INK_ON_SURFACE_PAIRS = tuple((ink, surface) for ink in _INKS for surface in _SURFACES) + tuple(
    (ink, surface) for ink in _ACCENT_INKS for surface in _SURFACES_UNDER_ACCENT_INKS
)
_TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM = (
    ("--mark-bg", ("--ink-primary",), WCAG_AAA_MINIMUM_CONTRAST),
    ("--accent-surface", ("--ink-primary", "--ink-body", "--accent", "--accent-hover"), WCAG_AA_MINIMUM_CONTRAST),
)
_HEX_TOKEN = re.compile(r"(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})\s*(?:;|$)")
_RGBA_TOKEN = re.compile(r"(--[a-z0-9-]+)\s*:\s*rgba\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\)\s*(?:;|$)")
_PRINT_MEDIA_BLOCK_AT_END = re.compile(r"@media\s+print\s*\{([\s\S]*)\}\s*$")
_DARK_THEME_SELECTOR = r"(?<![\w\]-]):root"
_CHOSEN_LIGHT_THEME_SELECTOR = r':root\[data-theme=["\']?light["\']?\]'
_OS_LIGHT_THEME_SELECTOR = r"@media\s*\(\s*prefers-color-scheme\s*:\s*light\s*\)\s*\{\s*:root:not\(\[data-theme\]\)"


def _fails_wcag_aa(ratio: Optional[float]) -> bool:
    return ratio is not None and ratio < WCAG_AA_MINIMUM_CONTRAST


def _over(rgba: str, surface_hex: str) -> str:
    red, green, blue, alpha = (float(part) for part in rgba.split(","))
    under = _hex_to_rgb(surface_hex) or (0.0, 0.0, 0.0)
    blended = (alpha * top / 255.0 + (1 - alpha) * bottom for top, bottom in zip((red, green, blue), under))
    return "#" + "".join(f"{round(channel * 255):02x}" for channel in blended)


def _audit_translucent_backgrounds(label: str, tokens: Dict[str, str]) -> List[str]:
    missing = [background for background, _, _ in _TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM if "," not in tokens.get(background, "")]
    if missing:
        return [f"WCAG audit [{label}]: {k} is missing or not an rgba() color" for k in missing]
    errors: List[str] = []
    for background, inks, minimum in _TRANSLUCENT_BACKGROUNDS_AND_THE_INKS_ON_THEM:
        level = "AAA" if minimum >= WCAG_AAA_MINIMUM_CONTRAST else "AA"
        pairs = (
            (ink, surface, contrast_ratio(tokens[ink], _over(tokens[background], tokens[surface]))) for ink in inks for surface in _SURFACES
        )
        errors.extend(
            f"WCAG {level} contrast failure [{label}]: {ink} ({tokens[ink]}) on {background} over {surface} = {cr:.2f}:1 (< {minimum:g}:1)"
            for ink, surface, cr in pairs
            if cr is not None and cr < minimum
        )
    return errors


def _audit_token_map(label: str, tokens: Dict[str, str]) -> List[str]:
    missing = [k for k in _REQUIRED_TOKENS if not tokens.get(k, "").startswith("#")]
    if missing:
        return [f"WCAG audit [{label}]: {k} is missing or not a #rgb / #rrggbb color" for k in missing]
    errors: List[str] = []
    for ink, bg in _AUDITED_INK_ON_SURFACE_PAIRS:
        cr = contrast_ratio(tokens[ink], tokens[bg])
        if _fails_wcag_aa(cr):
            errors.append(f"WCAG AA contrast failure [{label}]: {ink} ({tokens[ink]}) on {bg} ({tokens[bg]}) = {cr:.2f}:1 (< 4.5:1)")
    cr = contrast_ratio(tokens["--accent-ink"], tokens["--accent"])
    if _fails_wcag_aa(cr):
        errors.append(f"WCAG AA contrast failure [{label}]: --accent-ink on --accent = {cr:.2f}:1 (< 4.5:1)")
    return errors + _audit_translucent_backgrounds(label, tokens)


def _token_block(css: str, selector: str) -> Optional[Dict[str, str]]:
    m = re.search(selector + r"\s*\{([^}]+)\}", css)
    if not m:
        return None
    declarations = m.group(1).replace(";", ";\n")
    translucent = {name: ",".join(parts) for name, *parts in _RGBA_TOKEN.findall(declarations)}
    return {**translucent, **dict(_HEX_TOKEN.findall(declarations))}


def _audit_theme_over_dark(label: str, theme_tokens: Optional[Dict[str, str]], dark: Dict[str, str], missing_theme_error: str) -> List[str]:
    if theme_tokens is None:
        return [missing_theme_error]
    return _audit_token_map(label, {**dark, **theme_tokens})


def audit_wcag_css(css: str) -> List[str]:
    print_block = _PRINT_MEDIA_BLOCK_AT_END.search(css)
    screen = css[: print_block.start()] if print_block else css
    dark = _token_block(screen, _DARK_THEME_SELECTOR)
    if dark is None:
        return ["WCAG audit: no :root dark theme tokens found"]
    errors = _audit_token_map("dark", dark)
    errors += _audit_theme_over_dark(
        "light",
        _token_block(screen, _CHOSEN_LIGHT_THEME_SELECTOR),
        dark,
        "WCAG audit: no :root[data-theme=light] theme tokens found",
    )
    errors += _audit_theme_over_dark(
        "light (OS)",
        _token_block(screen, _OS_LIGHT_THEME_SELECTOR),
        dark,
        "WCAG audit: no light theme for prefers-color-scheme: light (:root:not([data-theme]))",
    )
    print_tokens = _token_block(print_block.group(1), r":root") if print_block else None
    if print_tokens:
        errors += _audit_token_map("print", {**dark, **print_tokens})
    return errors


_PURPLE_OKLCH_HUES = (275.0, 345.0)
_PURPLE_MIN_OKLCH_CHROMA = 0.04
_NAMED_PURPLE_FAMILY = {
    "blueviolet": "#8a2be2",
    "darkmagenta": "#8b008b",
    "darkorchid": "#9932cc",
    "darkslateblue": "#483d8b",
    "darkviolet": "#9400d3",
    "fuchsia": "#ff00ff",
    "indigo": "#4b0082",
    "magenta": "#ff00ff",
    "mediumorchid": "#ba55d3",
    "mediumpurple": "#9370db",
    "mediumslateblue": "#7b68ee",
    "orchid": "#da70d6",
    "plum": "#dda0dd",
    "purple": "#800080",
    "rebeccapurple": "#663399",
    "slateblue": "#6a5acd",
    "thistle": "#d8bfd8",
    "violet": "#ee82ee",
}
_DECLARATION_BLOCK = re.compile(r"\{([^{}]*)\}")
_COLOR_SPELLING = re.compile(r"(?i)#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\([^()]*\)|\b[a-z]+\b")
_NUMBER = re.compile(r"-?[0-9]*\.?[0-9]+%?")


def _numbers(args: str) -> List[str]:
    return _NUMBER.findall(args)


def _fraction(number: str, scale_of_a_plain_number: float) -> float:
    return float(number[:-1]) / 100.0 if number.endswith("%") else float(number) / scale_of_a_plain_number


def _srgb_of_hex(spelling: str) -> Optional[Tuple[float, float, float]]:
    digits = spelling.lstrip("#")
    if len(digits) in (3, 4):
        digits = "".join(c * 2 for c in digits)
    return _hex_to_rgb(digits[:6]) if len(digits) in (6, 8) else None


def _srgb_of_rgb(args: str) -> Optional[Tuple[float, float, float]]:
    parts = _numbers(args)
    return (_fraction(parts[0], 255.0), _fraction(parts[1], 255.0), _fraction(parts[2], 255.0)) if len(parts) >= 3 else None


def _srgb_of_hsl(args: str) -> Optional[Tuple[float, float, float]]:
    parts = _numbers(args)
    if len(parts) < 3:
        return None
    return colorsys.hls_to_rgb(float(parts[0].rstrip("%")) % 360 / 360.0, _fraction(parts[2], 100.0), _fraction(parts[1], 100.0))


def _oklch_of_srgb(rgb: Tuple[float, float, float]) -> Tuple[float, float]:
    r, g, b = (c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb)
    long_, medium, short = (
        math.copysign(abs(v) ** (1 / 3), v)
        for v in (
            0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b,
            0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b,
            0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b,
        )
    )
    a = 1.9779984951 * long_ - 2.4285922050 * medium + 0.4505937099 * short
    b_axis = 0.0259040371 * long_ + 0.7827717662 * medium - 0.8086757660 * short
    return math.hypot(a, b_axis), math.degrees(math.atan2(b_axis, a)) % 360


def _oklch_of_oklch(args: str) -> Optional[Tuple[float, float]]:
    parts = _numbers(args)
    return (_fraction(parts[1], 1.0) * (0.4 if parts[1].endswith("%") else 1.0), float(parts[2]) % 360) if len(parts) >= 3 else None


def _chroma_and_hue(spelling: str) -> Optional[Tuple[float, float]]:
    lowered = spelling.lower()
    function, _, args = lowered.partition("(")
    readers = {"rgb": _srgb_of_rgb, "rgba": _srgb_of_rgb, "hsl": _srgb_of_hsl, "hsla": _srgb_of_hsl}
    if function == "oklch":
        return _oklch_of_oklch(args)
    if function in readers:
        rgb = readers[function](args)
    else:
        rgb = _srgb_of_hex(lowered if lowered.startswith("#") else _NAMED_PURPLE_FAMILY.get(lowered, ""))
    return _oklch_of_srgb(rgb) if rgb else None


def _is_purple(spelling: str) -> bool:
    chroma_and_hue = _chroma_and_hue(spelling)
    if chroma_and_hue is None:
        return False
    chroma, hue = chroma_and_hue
    return chroma >= _PURPLE_MIN_OKLCH_CHROMA and _PURPLE_OKLCH_HUES[0] <= hue < _PURPLE_OKLCH_HUES[1]


def purple_colors(css: str) -> List[str]:
    without_strings_or_comments = _CSS_STRING_OR_COMMENT.sub("", css)
    values = [
        declaration.partition(":")[2]
        for block in _DECLARATION_BLOCK.findall(without_strings_or_comments)
        for declaration in block.split(";")
    ]
    return [spelling for value in values for spelling in _COLOR_SPELLING.findall(value) if _is_purple(spelling)]
