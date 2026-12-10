import pathlib
import re
import sys
import time
from typing import Dict, List, Mapping, Tuple

from .blocks import _DIRECTIVE_OPEN, _FENCE_RE, _HEADING_RE
from .markdown import _extract_glossary
from .text import is_japanese, parse_frontmatter

Finding = Tuple[str, str]
PenalizedFinding = Tuple[int, Finding]

_LAST_SINGLE_WIDTH_CHARACTER = "⹿"
_UI_DIRECTIVES_WHOSE_OPTION_TITLES_ARE_H3 = ("picker", "cards")
_DIRECTIVE_CLOSE = re.compile(r":{3,}")
_ORDERED_LIST_ITEM = re.compile(r"^\d+[.)]\s")
_SECTION_STRUCTURE_PREFIXES = ("-", "*", "|", ":::", ">")
_PARAGRAPH_BREAK_PREFIXES = ("#", "-", "*", ">", "|", ":::", "```", "<")
_SENTENCE_END = re.compile(r"[。！？.!?](?:\s|$)")
_TLDR_OR_SUMMARY_BLOCK = re.compile(r"^:{3,}\s*(?:tldr|summary)\b", re.M)
_DEEP_BLOCK = re.compile(r"^:{3,}\s*deep\b", re.M)
_IMAGE_WITHOUT_ALT_TEXT = re.compile(r"!\[\s*\]\([^()\n]+\)")
_INLINE_CODE = re.compile(r"`[^`]+`")
_ACRONYM = re.compile(r"\b[A-Z][A-Z0-9]{2,}\b")
_ACRONYMS_EVERY_READER_KNOWS = {
    "HTML",
    "CSS",
    "URL",
    "CLI",
    "PDF",
    "PNG",
    "SVG",
    "JPG",
    "API",
    "JSON",
    "YAML",
    "HTTP",
    "HTTPS",
    "UTF",
    "FAQ",
    "README",
    "MIT",
}

_PROSE_WIDTH_THAT_NEEDS_A_SUMMARY = 900
_PROSE_WIDTH_THAT_NEEDS_DEEP_BLOCKS = 3600
_SECTION_WIDTH_THAT_NEEDS_STRUCTURE = 1800
_PARAGRAPH_WIDTH_LIMIT = 340
_PARAGRAPH_SENTENCE_LIMIT = 5
_ACRONYM_REPEATS_THAT_NEED_A_GLOSSARY_ENTRY = 3
_MOST_UNEXPLAINED_ACRONYMS_NAMED = 5

_MISSING_SUMMARY_PENALTY = 12
_SKIPPED_HEADING_LEVEL_PENALTY = 6
_LONG_UNSTRUCTURED_SECTION_PENALTY = 8
_WALL_OF_TEXT_PARAGRAPH_PENALTY = 6
_MOST_WALL_OF_TEXT_PENALTY = 20
_IMAGE_WITHOUT_ALT_TEXT_PENALTY = 6
_MOST_IMAGE_WITHOUT_ALT_TEXT_PENALTY = 12
_UNEXPLAINED_ACRONYMS_PENALTY = 8
_MISSING_DEEP_BLOCKS_PENALTY = 8


def _display_width(text: str) -> int:
    return sum(2 if character > _LAST_SINGLE_WIDTH_CHARACTER else 1 for character in text)


def _in_language(ja: bool, japanese: str, english: str) -> str:
    return japanese if ja else english


def _prose_lines_without_code_or_ui_option_titles(lines: List[str]) -> List[str]:
    prose_lines: List[str] = []
    in_code = False
    ui_depth = 0
    for line in lines:
        stripped = line.strip()
        if _FENCE_RE.match(stripped):
            in_code = not in_code
            continue
        if in_code:
            continue
        directive = _DIRECTIVE_OPEN.match(stripped)
        if directive:
            opens_or_nests_in_ui_block = directive.group(2).lower() in _UI_DIRECTIVES_WHOSE_OPTION_TITLES_ARE_H3 or ui_depth > 0
            ui_depth += int(opens_or_nests_in_ui_block)
            prose_lines.append(line)
            continue
        if _DIRECTIVE_CLOSE.fullmatch(stripped) and ui_depth > 0:
            ui_depth -= 1
            prose_lines.append(line)
            continue
        is_ui_option_title = ui_depth > 0 and stripped.startswith("### ")
        prose_lines.append("" if is_ui_option_title else line)
    return prose_lines


def _missing_summary_finding(meta: Mapping[str, str], body: str, prose_width: int, ja: bool) -> List[PenalizedFinding]:
    if prose_width <= _PROSE_WIDTH_THAT_NEEDS_A_SUMMARY or meta.get("lead") or _TLDR_OR_SUMMARY_BLOCK.search(body):
        return []
    message = _in_language(
        ja,
        "冒頭に lead または :::tldr（3行まとめ）を追加すると、読み手が全体像を3秒で掴めます。",
        "Add frontmatter `lead:` or a `:::tldr` block so readers grasp the takeaway in seconds.",
    )
    return [(_MISSING_SUMMARY_PENALTY, ("summary", message))]


class _Section:
    def __init__(self, heading_level: int = 0, heading_text: str = ""):
        self.heading_level = heading_level
        self.heading_text = heading_text
        self.title = heading_text.strip()
        self.width = 0
        self.has_lists_tables_or_quotes = False

    def add_line(self, stripped_line: str) -> None:
        if stripped_line.startswith(_SECTION_STRUCTURE_PREFIXES) or _ORDERED_LIST_ITEM.match(stripped_line):
            self.has_lists_tables_or_quotes = True
        self.width += _display_width(stripped_line)

    def is_long_without_structure(self) -> bool:
        return bool(self.title) and self.width > _SECTION_WIDTH_THAT_NEEDS_STRUCTURE and not self.has_lists_tables_or_quotes


def _split_into_sections(prose_lines: List[str]) -> List[_Section]:
    sections = [_Section()]
    for line in prose_lines:
        heading = _HEADING_RE.match(line.strip())
        if heading:
            sections.append(_Section(len(heading.group(1)), heading.group(2)))
            continue
        sections[-1].add_line(line.strip())
    return sections


def _skipped_heading_finding(previous: _Section, current: _Section, ja: bool) -> List[PenalizedFinding]:
    if not previous.heading_level or current.heading_level <= previous.heading_level + 1:
        return []
    message = _in_language(
        ja,
        f"見出し階層が飛んでいます（h{previous.heading_level} → h{current.heading_level}: {current.heading_text}）",
        f"Skipped heading level h{previous.heading_level} -> h{current.heading_level}: {current.heading_text}",
    )
    return [(_SKIPPED_HEADING_LEVEL_PENALTY, ("heading", message))]


def _long_section_finding(section: _Section, ja: bool) -> List[PenalizedFinding]:
    if not section.is_long_without_structure():
        return []
    message = _in_language(
        ja,
        f"「{section.title}」節が長文のまま続いています（表・箇条書き・小見出しで分割すると読みやすくなります）",
        f"Section '{section.title}' is very long without lists, tables, or subheadings.",
    )
    return [(_LONG_UNSTRUCTURED_SECTION_PENALTY, ("section", message))]


def _heading_and_section_findings(prose_lines: List[str], ja: bool) -> List[PenalizedFinding]:
    sections = _split_into_sections(prose_lines)
    findings: List[PenalizedFinding] = []
    for section_before_heading, section_after_heading in zip(sections, sections[1:]):
        findings += _skipped_heading_finding(section_before_heading, section_after_heading, ja)
        findings += _long_section_finding(section_before_heading, ja)
    return findings


def _ends_paragraph(stripped_line: str) -> bool:
    return not stripped_line or stripped_line.startswith(_PARAGRAPH_BREAK_PREFIXES) or bool(_ORDERED_LIST_ITEM.match(stripped_line))


def _paragraphs(prose_lines: List[str]) -> List[str]:
    paragraphs: List[str] = []
    current_paragraph_lines: List[str] = []
    for line in prose_lines + [""]:
        stripped = line.strip()
        if not _ends_paragraph(stripped):
            current_paragraph_lines.append(stripped)
            continue
        if current_paragraph_lines:
            paragraphs.append(" ".join(current_paragraph_lines))
        current_paragraph_lines = []
    return paragraphs


def _is_wall_of_text(paragraph: str) -> bool:
    return _display_width(paragraph) > _PARAGRAPH_WIDTH_LIMIT or len(_SENTENCE_END.findall(paragraph)) >= _PARAGRAPH_SENTENCE_LIMIT


def _wall_of_text_finding(prose_lines: List[str], ja: bool) -> List[PenalizedFinding]:
    long_paras = sum(1 for paragraph in _paragraphs(prose_lines) if _is_wall_of_text(paragraph))
    if not long_paras:
        return []
    message = _in_language(
        ja,
        f"長すぎる段落が {long_paras} 箇所あります（1段落は 1〜3 文・全角 150 字以内が理想です）",
        f"{long_paras} wall-of-text paragraph(s) found (aim for 1–3 sentences per paragraph).",
    )
    return [(min(_MOST_WALL_OF_TEXT_PENALTY, long_paras * _WALL_OF_TEXT_PARAGRAPH_PENALTY), ("paragraph", message))]


def _missing_alt_text_finding(prose_text: str, ja: bool) -> List[PenalizedFinding]:
    no_alt = len(_IMAGE_WITHOUT_ALT_TEXT.findall(prose_text))
    if not no_alt:
        return []
    message = _in_language(ja, f"代替テキスト（alt）が空の画像が {no_alt} 件あります", f"{no_alt} image(s) missing alt text.")
    return [(min(_MOST_IMAGE_WITHOUT_ALT_TEXT_PENALTY, no_alt * _IMAGE_WITHOUT_ALT_TEXT_PENALTY), ("a11y", message))]


def _is_explained(acronym: str, glossary_terms: List[str]) -> bool:
    if acronym in _ACRONYMS_EVERY_READER_KNOWS:
        return True
    lowered = acronym.lower()
    return any(lowered in term for term in glossary_terms)


def _most_frequent_unexplained_acronyms(lines: List[str], prose_text: str) -> List[str]:
    _, glossary = _extract_glossary(lines)
    glossary_terms = [term.lower() for term in glossary]
    acronyms = _ACRONYM.findall(_INLINE_CODE.sub(" ", prose_text))
    counts: Dict[str, int] = {}
    for acronym in acronyms:
        if not _is_explained(acronym, glossary_terms):
            counts[acronym] = counts.get(acronym, 0) + 1
    by_frequency = sorted(counts.items(), key=lambda item: -item[1])
    frequent = [acronym for acronym, count in by_frequency if count >= _ACRONYM_REPEATS_THAT_NEED_A_GLOSSARY_ENTRY]
    return frequent[:_MOST_UNEXPLAINED_ACRONYMS_NAMED]


def _unexplained_acronyms_finding(lines: List[str], prose_text: str, ja: bool) -> List[PenalizedFinding]:
    unexplained = _most_frequent_unexplained_acronyms(lines, prose_text)
    if not unexplained:
        return []
    joined = ", ".join(unexplained)
    message = _in_language(
        ja,
        f"頻出する略語・専門語が用語集に未登録です: {joined}（:::glossary に追加すると自動で ? バルーンが付きます）",
        f"Frequent unexplained acronyms: {joined} (add to :::glossary for automatic ? balloons).",
    )
    return [(_UNEXPLAINED_ACRONYMS_PENALTY, ("glossary", message))]


def _missing_deep_blocks_finding(body: str, prose_width: int, ja: bool) -> List[PenalizedFinding]:
    if prose_width <= _PROSE_WIDTH_THAT_NEEDS_DEEP_BLOCKS or _DEEP_BLOCK.search(body):
        return []
    message = _in_language(
        ja,
        "文量が多いページです。仕様表や詳細コードを :::deep で囲むと「かんたん / くわしく」切替が有効になります。",
        "Long document without :::deep blocks — wrapping specs in :::deep enables the Simple | Full toggle.",
    )
    return [(_MISSING_DEEP_BLOCKS_PENALTY, ("depth", message))]


def diagnose_markdown(src: str) -> Tuple[int, List[Finding]]:
    meta, body = parse_frontmatter(src)
    ja = is_japanese(body)
    lines = body.split("\n")
    prose_lines = _prose_lines_without_code_or_ui_option_titles(lines)
    prose_text = "\n".join(prose_lines)
    prose_width = _display_width(re.sub(r"\s+", "", prose_text))
    penalized_findings = [
        *_missing_summary_finding(meta, body, prose_width, ja),
        *_heading_and_section_findings(prose_lines, ja),
        *_wall_of_text_finding(prose_lines, ja),
        *_missing_alt_text_finding(prose_text, ja),
        *_unexplained_acronyms_finding(lines, prose_text, ja),
        *_missing_deep_blocks_finding(body, prose_width, ja),
    ]
    score = 100 - sum(penalty for penalty, _ in penalized_findings)
    return max(0, score), [finding for _, finding in penalized_findings]


def _readability_grade(score: int) -> str:
    if score >= 90:
        return "A"
    if score >= 75:
        return "B"
    if score >= 60:
        return "C"
    return "D"


def report_markdown(path: str) -> int:
    t0 = time.perf_counter()
    src = pathlib.Path(path).resolve()
    if not src.exists():
        sys.exit(f"dockit check: file not found: {src}")
    raw = src.read_text(encoding="utf-8")
    score, findings = diagnose_markdown(raw)
    ms = (time.perf_counter() - t0) * 1000.0
    print(f"dockit check: {src.name} — Readability Score {score}/100 ({_readability_grade(score)}) in {ms:.2f}ms")
    if not findings:
        print("  ✓ No cognitive-load issues found. Crisp and scannable!")
    for cat, msg in findings:
        print(f"  [{cat}] {msg}")
    return 0
