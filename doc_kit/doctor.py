"""The zero-LLM readability coach behind `dockit check` on a Markdown file."""

import pathlib
import re
import sys
import time
from typing import Dict, List, Tuple

from .markdown import _DIRECTIVE_OPEN, _FENCE_RE, _HEADING_RE, _extract_glossary
from .text import is_japanese, parse_frontmatter


# ---------------------------------------------------------------------------
# Cognitive Load Coach (dockit check on .md — Zero-LLM, ~1 ms of analysis)
# ---------------------------------------------------------------------------
def diagnose_markdown(src: str) -> Tuple[int, List[Tuple[str, str]]]:
    """Analyze a Markdown document for cognitive load & readability issues."""
    meta, body = parse_frontmatter(src)
    ja = is_japanese(body)
    lines = body.split("\n")
    findings: List[Tuple[str, str]] = []
    score = 100

    # Strip fenced code blocks and track :::picker / :::cards so option titles aren't flagged as skipped h1->h3
    prose_lines: List[str] = []
    in_code = False
    ui_depth = 0
    for l in lines:
        st = l.strip()
        if _FENCE_RE.match(st):
            in_code = not in_code
            continue
        if in_code:
            continue
        dm = _DIRECTIVE_OPEN.match(st)
        if dm:
            if dm.group(2).lower() in ("picker", "cards") or ui_depth > 0:
                ui_depth += 1
            prose_lines.append(l)
            continue
        if re.fullmatch(r":{3,}", st) and ui_depth > 0:
            ui_depth -= 1
            prose_lines.append(l)
            continue
        prose_lines.append("" if (ui_depth > 0 and st.startswith("### ")) else l)
    prose_text = "\n".join(prose_lines)
    prose_len = sum(2 if c > "\u2e7f" else 1 for c in re.sub(r"\s+", "", prose_text))

    # 1. Missing lead or :::tldr on longer docs
    has_tldr = bool(re.search(r"^:{3,}\s*(?:tldr|summary)\b", body, re.M))
    if prose_len > 900 and not meta.get("lead") and not has_tldr:
        score -= 12
        findings.append(
            (
                "summary",
                "冒頭に lead または :::tldr（3行まとめ）を追加すると、読み手が全体像を3秒で掴めます。"
                if ja
                else "Add frontmatter `lead:` or a `:::tldr` block so readers grasp the takeaway in seconds.",
            )
        )

    # 2. Skipped heading levels & long sections
    prev_lvl = 0
    sec_chars = 0
    sec_title = ""
    sec_has_struct = False
    for l in prose_lines:
        hm = _HEADING_RE.match(l.strip())
        if hm:
            lvl = len(hm.group(1))
            if prev_lvl and lvl > prev_lvl + 1:
                score -= 6
                findings.append(
                    (
                        "heading",
                        f"見出し階層が飛んでいます（h{prev_lvl} → h{lvl}: {hm.group(2)}）"
                        if ja
                        else f"Skipped heading level h{prev_lvl} -> h{lvl}: {hm.group(2)}",
                    )
                )
            if sec_title and sec_chars > 1800 and not sec_has_struct:
                score -= 8
                findings.append(
                    (
                        "section",
                        f"「{sec_title}」節が長文のまま続いています（表・箇条書き・小見出しで分割すると読みやすくなります）"
                        if ja
                        else f"Section '{sec_title}' is very long without lists, tables, or subheadings.",
                    )
                )
            prev_lvl = lvl
            sec_title = hm.group(2).strip()
            sec_chars = 0
            sec_has_struct = False
        else:
            st = l.strip()
            if st.startswith(("-", "*", "|", ":::", ">")) or re.match(r"^\d+[.)]\s", st):
                sec_has_struct = True
            sec_chars += sum(2 if c > "\u2e7f" else 1 for c in st)

    # 3. Wall-of-text paragraphs
    long_paras = 0
    cur_p: List[str] = []
    for l in prose_lines + [""]:
        st = l.strip()
        if not st or st.startswith(("#", "-", "*", ">", "|", ":::", "```", "<")) or re.match(r"^\d+[.)]\s", st):
            if cur_p:
                p = " ".join(cur_p)
                w = sum(2 if c > "\u2e7f" else 1 for c in p)
                sents = len(re.findall(r"[。！？.!?](?:\s|$)", p))
                if w > 340 or sents >= 5:
                    long_paras += 1
                cur_p = []
        else:
            cur_p.append(st)
    if long_paras:
        score -= min(20, long_paras * 6)
        findings.append(
            (
                "paragraph",
                f"長すぎる段落が {long_paras} 箇所あります（1段落は 1〜3 文・全角 150 字以内が理想です）"
                if ja
                else f"{long_paras} wall-of-text paragraph(s) found (aim for 1–3 sentences per paragraph).",
            )
        )

    # 4. Missing alt text on images
    no_alt = len(re.findall(r"!\[\s*\]\([^()\n]+\)", prose_text))
    if no_alt:
        score -= min(12, no_alt * 6)
        findings.append(("a11y", f"代替テキスト（alt）が空の画像が {no_alt} 件あります" if ja else f"{no_alt} image(s) missing alt text."))

    # 5. Frequent undefined acronyms (jargon without :::glossary)
    _, gloss_map = _extract_glossary(lines)
    known = {k.lower() for k in gloss_map}
    acronyms = re.findall(r"\b[A-Z][A-Z0-9]{2,}\b", re.sub(r"`[^`]+`", " ", prose_text))
    common_ok = {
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
    counts: Dict[str, int] = {}
    for a in acronyms:
        al = a.lower()
        if a not in common_ok and not any(al in k for k in known):
            counts[a] = counts.get(a, 0) + 1
    unexplained = [k for k, v in sorted(counts.items(), key=lambda x: -x[1]) if v >= 3][:5]
    if unexplained:
        score -= 8
        joined = ", ".join(unexplained)
        findings.append(
            (
                "glossary",
                f"頻出する略語・専門語が用語集に未登録です: {joined}（:::glossary に追加すると自動で ? バルーンが付きます）"
                if ja
                else f"Frequent unexplained acronyms: {joined} (add to :::glossary for automatic ? balloons).",
            )
        )

    # 6. Long doc without :::deep
    if prose_len > 3600 and not re.search(r"^:{3,}\s*deep\b", body, re.M):
        score -= 8
        findings.append(
            (
                "depth",
                "文量が多いページです。仕様表や詳細コードを :::deep で囲むと「かんたん / くわしく」切替が有効になります。"
                if ja
                else "Long document without :::deep blocks — wrapping specs in :::deep enables the Simple | Full toggle.",
            )
        )

    return max(0, score), findings


def report_markdown(path: str) -> int:
    """`dockit check` on a Markdown file: the readability score and what to improve (advice: always exit 0)."""
    t0 = time.perf_counter()
    src = pathlib.Path(path).resolve()
    if not src.exists():
        sys.exit(f"dockit check: file not found: {src}")
    raw = src.read_text(encoding="utf-8")
    score, findings = diagnose_markdown(raw)
    ms = (time.perf_counter() - t0) * 1000.0
    grade = "A" if score >= 90 else ("B" if score >= 75 else ("C" if score >= 60 else "D"))
    print(f"dockit check: {src.name} — Readability Score {score}/100 ({grade}) in {ms:.2f}ms")
    if not findings:
        print("  ✓ No cognitive-load issues found. Crisp and scannable!")
    else:
        for cat, msg in findings:
            print(f"  [{cat}] {msg}")
    return 0
