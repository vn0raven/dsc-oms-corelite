"""Build CS 213 Core-Lite Complete Documentation (PDF & DOCX with rendered Crow's Foot ERDs)
and Live Demo Guide (PDF).

Usage (requires Playwright + Chromium):
  python scripts/build_docs.py
"""
from __future__ import annotations

from dataclasses import dataclass
import base64
import html
from pathlib import Path
import re
import struct
import tempfile
from xml.sax.saxutils import escape as xml_escape
from zipfile import ZipFile, ZIP_DEFLATED

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
EXPORTS = DOCS / "exports"
SEAL_PATH = DOCS / "assets" / "usep_seal.png"

COVER_TITLE = "DESIGN OF DSC OMS CORE-LITE: A NORMALIZED POSTGRESQL SYSTEM FOR STUDENT ORGANIZATIONS"
COVER_SUBJECT = "CS 213 – Database Management System"
COVER_AUTHOR = "Vhon Raven Dingal"
COVER_DATE = "December 2026"

INPUT_DOCS = [
    DOCS / "01_PROJECT_DOCUMENTATION.md",
    DOCS / "02_THREE_LEVEL_ERDS_AND_NORMALIZATION.md",
    DOCS / "03_DATA_DICTIONARY.md",
    DOCS / "04_TEST_PLAN_AND_EXECUTED_REPORT.md",
]

CAPTIONS = [
    "Figure 1.1 — Three-Tier Client-Server Architecture (Browser, Express Server, PostgreSQL 18)",
    "Figure 2.1 — Level 1: Conceptual Crow's Foot ERD",
    "Figure 2.2 — Level 2: Logical Crow's Foot ERD (Normalized through 3NF)",
    "Figure 2.3 — Level 3: Physical Crow's Foot ERD (PostgreSQL 18)",
]


@dataclass
class Block:
    kind: str
    data: object
    level: int = 0
    ordered: bool = False
    lang: str = ""
    diagram_index: int = -1


def split_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    return [c.strip() for c in s.split("|")]


def is_sep(line: str) -> bool:
    parts = split_row(line)
    return bool(parts) and all(re.fullmatch(r":?-{2,}:?", p.replace(" ", "")) for p in parts)


def parse_md(md: str, diag_counter: list[int]) -> list[Block]:
    lines = md.splitlines()
    blocks: list[Block] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        s = line.strip()
        if not s:
            i += 1
            continue
        if re.fullmatch(r"-{3,}", s):
            blocks.append(Block("hr", None))
            i += 1
            continue
        if s.startswith("```"):
            lang = s[3:].strip().lower()
            i += 1
            code_lines: list[str] = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i])
                i += 1
            i += 1
            code = "\n".join(code_lines)
            if lang == "mermaid":
                idx = diag_counter[0]
                diag_counter[0] += 1
                blocks.append(Block("mermaid", code, diagram_index=idx))
            else:
                blocks.append(Block("code", code, lang=lang))
            continue
        m = re.match(r"^(#{1,4})\s+(.*)$", s)
        if m:
            blocks.append(Block("heading", m.group(2).strip(), level=len(m.group(1))))
            i += 1
            continue
        im = re.match(r"^!\[([^\]]*)\]\(([^)]+)\)$", s)
        if im:
            blocks.append(Block("image", {"alt": im.group(1).strip(), "path": im.group(2).strip()}))
            i += 1
            continue
        if "|" in line and i + 1 < len(lines) and is_sep(lines[i + 1]):
            headers = split_row(line)
            i += 2
            rows: list[list[str]] = []
            while i < len(lines) and lines[i].strip() and "|" in lines[i]:
                rows.append(split_row(lines[i]))
                i += 1
            blocks.append(Block("table", {"headers": headers, "rows": rows}))
            continue
        if re.match(r"^\s*(?:[-*]|\d+\.)\s+", line):
            items: list[tuple[int, bool, str]] = []
            while i < len(lines):
                lm = re.match(r"^(\s*)(?:([-*])|(\d+)\.)\s+(.*)$", lines[i])
                if not lm:
                    break
                items.append((len(lm.group(1)), lm.group(3) is not None, lm.group(4).strip()))
                i += 1
            blocks.append(Block("list", items))
            continue
        para: list[str] = [s]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if not nxt or nxt.startswith(("#", "```", "|")) or re.fullmatch(r"-{3,}", nxt) or re.match(r"^\s*(?:[-*]|\d+\.)\s+", lines[i]):
                break
            para.append(nxt)
            i += 1
        blocks.append(Block("paragraph", " ".join(para)))
    return blocks


def inline_html(text: str) -> str:
    text = text.replace("<br>", "\n")
    tokens: list[tuple[str, str]] = []
    pos = 0
    for m in re.finditer(r"`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*", text):
        if m.start() > pos:
            tokens.append(("text", text[pos : m.start()]))
        if m.group(1) is not None:
            tokens.append(("code", m.group(1)))
        elif m.group(2) is not None:
            tokens.append(("link", m.group(2)))
        elif m.group(4) is not None:
            tokens.append(("bold", m.group(4)))
        elif m.group(5) is not None:
            tokens.append(("em", m.group(5)))
        pos = m.end()
    if pos < len(text):
        tokens.append(("text", text[pos:]))
    out: list[str] = []
    for k, v in tokens:
        e = html.escape(v).replace("\n", "<br/>")
        if k == "code":
            out.append(f"<code>{e}</code>")
        elif k == "bold":
            out.append(f"<strong>{e}</strong>")
        elif k == "em":
            out.append(f"<em>{e}</em>")
        else:
            out.append(e)
    return "".join(out)


def render_blocks_html(blocks: list[Block]) -> str:
    parts: list[str] = []
    for b in blocks:
        if b.kind == "hr":
            continue
        if b.kind == "heading":
            tag = f"h{min(max(b.level, 1), 4)}"
            parts.append(f"<{tag}>{inline_html(str(b.data))}</{tag}>")
        elif b.kind == "paragraph":
            parts.append(f"<p>{inline_html(str(b.data))}</p>")
        elif b.kind == "code":
            parts.append(f"<pre><code>{html.escape(str(b.data))}</code></pre>")
        elif b.kind == "mermaid":
            cap = CAPTIONS[b.diagram_index] if 0 <= b.diagram_index < len(CAPTIONS) else f"Figure {b.diagram_index + 1}"
            parts.append(
                f'<div class="diagram-block"><div class="mermaid" data-diag-index="{b.diagram_index}">{html.escape(str(b.data))}</div>'
                f'<div class="caption">{html.escape(cap)}</div></div>'
            )
        elif b.kind == "image":
            img_info = b.data  # type: ignore
            img_file = DOCS / str(img_info["path"])
            if img_file.exists():
                b64 = base64.b64encode(img_file.read_bytes()).decode("ascii")
                alt = html.escape(str(img_info["alt"]))
                parts.append(
                    f'<figure class="figure-block"><img src="data:image/png;base64,{b64}" alt="{alt}" />'
                    f'<figcaption class="caption">{alt}</figcaption></figure>'
                )
        elif b.kind == "table":
            td = b.data  # type: ignore
            ths = "".join(f"<th>{inline_html(h)}</th>" for h in td["headers"])
            trs = "".join("<tr>" + "".join(f"<td>{inline_html(c)}</td>" for c in r) + "</tr>" for r in td["rows"])
            parts.append(f"<table><thead><tr>{ths}</tr></thead><tbody>{trs}</tbody></table>")
        elif b.kind == "list":
            items = b.data  # type: ignore
            tag = "ol" if items and items[0][1] else "ul"
            lis = "".join(f"<li>{inline_html(txt)}</li>" for _, _, txt in items)
            parts.append(f"<{tag}>{lis}</{tag}>")
    return "\n".join(parts)


DOC_CSS = """
body { font-family: "Times New Roman", Georgia, serif; color: #000; font-size: 10.2pt; line-height: 1.42; margin: 0; }
.cover { page-break-after: always; break-after: page; padding-top: 0.35in; text-align: center; font-size: 12pt; line-height: 1.55; }
.cover .cover-title { font-size: 15pt; font-weight: bold; text-transform: uppercase; letter-spacing: 0.3pt; margin: 0 auto 24pt; max-width: 6.4in; line-height: 1.35; }
.cover .cover-seal { width: 1.65in; height: 1.65in; object-fit: contain; display: block; margin: 0 auto 26pt; }
.cover .cover-line { margin: 0; }
.cover .cover-bold { font-weight: bold; }
.cover .cover-rule { width: 3.4in; border: none; border-top: 1pt solid #000; margin: 20pt auto; }
.cover .cover-author { font-weight: bold; margin-top: 6pt; }
h1 { font-size: 15pt; margin: 16pt 0 6pt; page-break-after: avoid; break-after: avoid; }
h2 { font-size: 12.5pt; margin: 13pt 0 5pt; page-break-after: avoid; break-after: avoid; }
h3 { font-size: 11pt; margin: 10pt 0 4pt; page-break-after: avoid; break-after: avoid; }
h4 { font-size: 10.2pt; margin: 8pt 0 4pt; page-break-after: avoid; break-after: avoid; }
p { margin: 0 0 6pt; orphans: 3; widows: 3; }
ul, ol { margin: 0 0 8pt 18pt; padding: 0; }
li { margin-bottom: 3pt; }
code { font-family: Consolas, monospace; font-size: 8.8pt; background: #f3f4f6; padding: 1pt 3pt; }
pre { background: #f3f4f6; border: 1px solid #d1d5db; padding: 8pt; font-size: 8.5pt; white-space: pre-wrap; page-break-inside: avoid; break-inside: avoid; }
table { width: 100%; border-collapse: collapse; margin: 10pt 0 14pt; font-size: 8.8pt; border-top: 1.5pt solid #000; border-bottom: 1.5pt solid #000; page-break-inside: auto; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; break-inside: avoid; }
th, td { border: none; padding: 4pt 6pt; vertical-align: top; text-align: left; }
th { border-top: 1.5pt solid #000; border-bottom: 0.75pt solid #000; background: transparent; font-weight: bold; padding: 5pt 6pt; vertical-align: bottom; }
tbody tr:first-child td { padding-top: 6pt; }
tbody tr:last-child td { padding-bottom: 6pt; }
.section { page-break-before: always; break-before: page; }
.diagram-block { margin: 8pt 0 12pt; text-align: center; page-break-inside: avoid; break-inside: avoid; }
.diagram-block svg { max-width: 100%; max-height: 7.4in; width: auto; height: auto; }
.figure-block { margin: 8pt 0 14pt; text-align: center; page-break-inside: avoid; break-inside: avoid; }
.figure-block img { max-width: 100%; max-height: 3.55in; width: auto; height: auto; border: 0.75pt solid #cbd5e1; display: block; margin: 0 auto 4pt; }
.caption { font-size: 9pt; font-weight: bold; margin-top: 4pt; }
"""


def png_size(data: bytes) -> tuple[int, int]:
    w, h = struct.unpack(">II", data[16:24])
    return w, h


def strip_md(text: str) -> str:
    text = text.replace("<br>", " ")
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1", text)
    return re.sub(r"[`*]", "", text)


def docx_image_para(rid: str, cx: int, cy: int, doc_pr_id: int, name: str, keep_next: bool = False) -> str:
    kn = "<w:keepNext/>" if keep_next else ""
    return (
        f'<w:p><w:pPr><w:jc w:val="center"/>{kn}<w:spacing w:after="100"/></w:pPr><w:r><w:drawing>'
        f'<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">'
        f'<wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{doc_pr_id}" name="{xml_escape(name)}"/>'
        f'<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        f'<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:nvPicPr><pic:cNvPr id="0" name="{xml_escape(name)}"/><pic:cNvPicPr/></pic:nvPicPr>'
        f'<pic:blipFill><a:blip r:embed="{rid}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
        f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
        f'</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    )


def build_docx(parsed_docs: list[list[Block]], diagram_pngs: list[bytes], seal_png: bytes, out_path: Path) -> None:
    ns_w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    body_xml: list[str] = []
    img_rels: list[tuple[str, str, bytes]] = []
    ev_counter = 0

    def p_xml(text: str, bold: bool = False, size_half_pt: int = 21, center: bool = False, after: int = 100, keep_next: bool = False) -> str:
        jc = '<w:jc w:val="center"/>' if center else ""
        kn = "<w:keepNext/>" if keep_next else ""
        rpr = f'<w:rPr>{"<w:b/>" if bold else ""}<w:sz w:val="{size_half_pt}"/><w:szCs w:val="{size_half_pt}"/></w:rPr>'
        return f'<w:p><w:pPr>{jc}{kn}<w:spacing w:after="{after}"/></w:pPr><w:r>{rpr}<w:t xml:space="preserve">{xml_escape(strip_md(text))}</w:t></w:r></w:p>'

    def rule_xml() -> str:
        return (
            '<w:p><w:pPr><w:jc w:val="center"/><w:ind w:left="2160" w:right="2160"/>'
            '<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="1" w:color="000000"/></w:pBdr>'
            '<w:spacing w:before="180" w:after="240"/></w:pPr></w:p>'
        )

    # USeP CIC Cover Page
    body_xml.append(p_xml(COVER_TITLE, bold=True, size_half_pt=28, center=True, after=320))
    if seal_png:
        seal_rid = f"rId{len(img_rels) + 1}"
        img_rels.append((seal_rid, "media/usep_seal.png", seal_png))
        seal_emu = 1480000  # ~1.62 in
        body_xml.append(docx_image_para(seal_rid, seal_emu, seal_emu, 100, "usep_seal.png"))
    body_xml.append(p_xml("A Research Paper Presented to the Faculty of the", size_half_pt=24, center=True, after=60))
    body_xml.append(p_xml("COLLEGE OF INFORMATION AND COMPUTING", bold=True, size_half_pt=24, center=True, after=60))
    body_xml.append(p_xml("University of Southeastern Philippines Davao City", size_half_pt=24, center=True, after=120))
    body_xml.append(rule_xml())
    body_xml.append(p_xml("In Partial Fulfillment of the Requirement for the Subject", size_half_pt=24, center=True, after=80))
    body_xml.append(p_xml(COVER_SUBJECT, bold=True, size_half_pt=24, center=True, after=80))
    body_xml.append(p_xml("Bachelor of Science in Computer Science", size_half_pt=24, center=True, after=60))
    body_xml.append(p_xml("Major in Data Science", size_half_pt=24, center=True, after=120))
    body_xml.append(rule_xml())
    body_xml.append(p_xml(COVER_AUTHOR, bold=True, size_half_pt=24, center=True, after=80))
    body_xml.append(p_xml(COVER_DATE, size_half_pt=24, center=True, after=100))

    for blocks in parsed_docs:
        body_xml.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        for b in blocks:
            if b.kind == "heading":
                sz = 28 if b.level == 1 else 24 if b.level == 2 else 22
                body_xml.append(p_xml(str(b.data), bold=True, size_half_pt=sz, keep_next=True))
            elif b.kind == "paragraph":
                body_xml.append(p_xml(str(b.data)))
            elif b.kind == "code":
                body_xml.append(p_xml(str(b.data), size_half_pt=18))
            elif b.kind == "list":
                for n_idx, (_, is_ord, txt) in enumerate(b.data, start=1):  # type: ignore
                    prefix = f"{n_idx}. " if is_ord else "• "
                    body_xml.append(p_xml(prefix + txt))
            elif b.kind == "table":
                td = b.data  # type: ignore
                all_rows = [td["headers"], *td["rows"]]
                last_idx = len(all_rows) - 1
                rows_xml = []
                for r_i, row in enumerate(all_rows):
                    top_b = '<w:top w:val="single" w:sz="12" w:color="000000"/>' if r_i == 0 else '<w:top w:val="none"/>'
                    if r_i == 0 and last_idx == 0:
                        bot_b = '<w:bottom w:val="single" w:sz="12" w:color="000000"/>'
                    elif r_i == 0:
                        bot_b = '<w:bottom w:val="single" w:sz="6" w:color="000000"/>'
                    elif r_i == last_idx:
                        bot_b = '<w:bottom w:val="single" w:sz="12" w:color="000000"/>'
                    else:
                        bot_b = '<w:bottom w:val="none"/>'
                    bdr = f'{top_b}<w:left w:val="none"/>{bot_b}<w:right w:val="none"/>'
                    cells = "".join(
                        f'<w:tc><w:tcPr><w:tcBorders>{bdr}</w:tcBorders></w:tcPr>{p_xml(c, bold=(r_i == 0), size_half_pt=18, after=40)}</w:tc>'
                        for c in row
                    )
                    tr_pr = '<w:trPr><w:cantSplit/>' + ('<w:tblHeader/>' if r_i == 0 else '') + '</w:trPr>'
                    rows_xml.append(f"<w:tr>{tr_pr}{cells}</w:tr>")
                tbl_pr = (
                    '<w:tblPr><w:tblW w:w="9360" w:type="dxa"/>'
                    '<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="90" w:type="dxa"/>'
                    '<w:bottom w:w="60" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>'
                )
                body_xml.append(f'<w:tbl>{tbl_pr}{"".join(rows_xml)}</w:tbl>')
            elif b.kind == "mermaid" and 0 <= b.diagram_index < len(diagram_pngs):
                png = diagram_pngs[b.diagram_index]
                rid = f"rId{len(img_rels) + 1}"
                img_rels.append((rid, f"media/diagram_{b.diagram_index + 1}.png", png))
                w_px, h_px = png_size(png)
                max_emu = 5900000
                cx = min(max_emu, w_px * 9525)
                cy = int(cx * (h_px / max(1, w_px)))
                body_xml.append(docx_image_para(rid, cx, cy, b.diagram_index + 1, f"Diagram{b.diagram_index + 1}", keep_next=True))
                cap = CAPTIONS[b.diagram_index] if b.diagram_index < len(CAPTIONS) else f"Figure {b.diagram_index + 1}"
                body_xml.append(p_xml(cap, bold=True, size_half_pt=18, center=True, after=160))
            elif b.kind == "image":
                img_info = b.data  # type: ignore
                img_file = DOCS / str(img_info["path"])
                if img_file.exists():
                    ev_counter += 1
                    png = img_file.read_bytes()
                    rid = f"rId{len(img_rels) + 1}"
                    img_rels.append((rid, f"media/evidence_{ev_counter}.png", png))
                    w_px, h_px = png_size(png)
                    max_w_emu = 5300000  # ~5.8 in
                    max_h_emu = 3100000  # ~3.4 in
                    cx = min(max_w_emu, w_px * 9525)
                    cy = int(cx * (h_px / max(1, w_px)))
                    if cy > max_h_emu:
                        cy = max_h_emu
                        cx = int(cy * (w_px / max(1, h_px)))
                    body_xml.append(docx_image_para(rid, cx, cy, 200 + ev_counter, f"Evidence{ev_counter}", keep_next=True))
                    body_xml.append(p_xml(str(img_info["alt"]), bold=True, size_half_pt=18, center=True, after=160))

    doc_xml = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{ns_w}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>{"".join(body_xml)}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body></w:document>'
    rels_items = "".join(
        f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="{target}"/>'
        for rid, target, _ in img_rels
    )
    rels_xml = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels_items}</Relationships>'
    pkg_rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    content_types = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'

    with ZipFile(out_path, "w", ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", pkg_rels)
        zf.writestr("word/document.xml", doc_xml)
        zf.writestr("word/_rels/document.xml.rels", rels_xml)
        for _, target, png in img_rels:
            zf.writestr(f"word/{target}", png)


def tex_escape(text: str) -> str:
    rep = {
        "\\": r"\textbackslash{}",
        "&": r"\&",
        "%": r"\%",
        "$": r"\$",
        "#": r"\#",
        "_": r"\_",
        "{": r"\{",
        "}": r"\}",
        "~": r"\textasciitilde{}",
        "^": r"\textasciicircum{}",
    }
    return "".join(rep.get(ch, ch) for ch in text)


def inline_tex(text: str) -> str:
    text = text.replace("<br>", " ")
    out: list[str] = []
    pos = 0
    for m in re.finditer(r"`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*", text):
        if m.start() > pos:
            out.append(tex_escape(text[pos : m.start()]))
        if m.group(1) is not None:
            out.append(rf"\texttt{{{tex_escape(m.group(1))}}}")
        elif m.group(2) is not None:
            out.append(tex_escape(m.group(2)))
        elif m.group(4) is not None:
            out.append(rf"\textbf{{{tex_escape(m.group(4))}}}")
        elif m.group(5) is not None:
            out.append(rf"\emph{{{tex_escape(m.group(5))}}}")
        pos = m.end()
    if pos < len(text):
        out.append(tex_escape(text[pos:]))
    return "".join(out)


def build_latex(parsed_docs: list[list[Block]], out_path: Path) -> None:
    lines: list[str] = [
        r"\documentclass[11pt,letterpaper]{article}",
        r"\usepackage[utf8]{inputenc}",
        r"\usepackage[T1]{fontenc}",
        r"\usepackage{mathptmx}",
        r"\usepackage[margin=0.75in]{geometry}",
        r"\usepackage{booktabs,longtable,array,graphicx,float}",
        r"\renewcommand{\arraystretch}{1.15}",
        r"\begin{document}",
        r"\begin{titlepage}",
        r"\centering",
        r"\vspace*{0.25in}",
        rf"{{\Large\bfseries {tex_escape(COVER_TITLE)}\par}}",
        r"\vspace{0.35in}",
        r"\includegraphics[width=1.65in]{../assets/usep_seal.png}\par",
        r"\vspace{0.35in}",
        r"{\large A Research Paper Presented to the Faculty of the\\",
        r"\textbf{COLLEGE OF INFORMATION AND COMPUTING}\\",
        r"University of Southeastern Philippines Davao City\par}",
        r"\vspace{0.25in}",
        r"\rule{3.4in}{0.8pt}\par",
        r"\vspace{0.25in}",
        r"{\large In Partial Fulfillment of the Requirement for the Subject\\",
        rf"\textbf{{{tex_escape(COVER_SUBJECT)}}}\\",
        r"Bachelor of Science in Computer Science\\",
        r"Major in Data Science\par}",
        r"\vspace{0.25in}",
        r"\rule{3.4in}{0.8pt}\par",
        r"\vspace{0.25in}",
        rf"{{\large \textbf{{{tex_escape(COVER_AUTHOR)}}}\\[4pt] {tex_escape(COVER_DATE)}\par}}",
        r"\end{titlepage}",
    ]

    for idx, blocks in enumerate(parsed_docs):
        if idx > 0:
            lines.append(r"\newpage")
        for b in blocks:
            if b.kind == "hr":
                continue
            if b.kind == "heading":
                cmd = "section*" if b.level == 1 else "subsection*" if b.level == 2 else "subsubsection*"
                lines.append(rf"\{cmd}{{{inline_tex(str(b.data))}}}")
            elif b.kind == "paragraph":
                lines.append(inline_tex(str(b.data)) + "\n")
            elif b.kind == "code":
                lines.append(r"\begin{verbatim}" + "\n" + str(b.data) + "\n" + r"\end{verbatim}")
            elif b.kind == "list":
                env = "enumerate" if b.data and b.data[0][1] else "itemize"  # type: ignore
                lines.append(rf"\begin{{{env}}}")
                for _, _, txt in b.data:  # type: ignore
                    lines.append(rf"\item {inline_tex(txt)}")
                lines.append(rf"\end{{{env}}}")
            elif b.kind == "table":
                td = b.data  # type: ignore
                ncols = max(1, len(td["headers"]))
                col_w = round(0.92 / ncols, 3)
                spec = " ".join([rf"p{{{col_w}\textwidth}}"] * ncols)
                lines.append(rf"\begin{{longtable}}{{{spec}}}")
                lines.append(r"\toprule")
                lines.append(" & ".join(rf"\textbf{{{inline_tex(h)}}}" for h in td["headers"]) + r" \\")
                lines.append(r"\midrule")
                lines.append(r"\endhead")
                for row in td["rows"]:
                    padded = list(row) + [""] * (ncols - len(row))
                    lines.append(" & ".join(inline_tex(c) for c in padded[:ncols]) + r" \\")
                lines.append(r"\bottomrule")
                lines.append(r"\end{longtable}")
            elif b.kind == "mermaid":
                cap = CAPTIONS[b.diagram_index] if 0 <= b.diagram_index < len(CAPTIONS) else f"Figure {b.diagram_index + 1}"
                lines.append(rf"\begin{{center}}\textbf{{{tex_escape(cap)}}} (rendered in PDF/DOCX)\end{{center}}")
            elif b.kind == "image":
                img_info = b.data  # type: ignore
                lines.append(
                    rf"\begin{{figure}}[H]\centering\includegraphics[width=0.92\textwidth]{{../{img_info['path']}}}"
                    rf"\caption{{{tex_escape(str(img_info['alt']))}}}\end{{figure}}"
                )

    lines.append(r"\end{document}")
    out_path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    EXPORTS.mkdir(parents=True, exist_ok=True)
    diag_counter = [0]
    parsed_docs = [parse_md(p.read_text(encoding="utf-8"), diag_counter) for p in INPUT_DOCS]

    sections = "\n".join(f'<section class="section">{render_blocks_html(blocks)}</section>' for blocks in parsed_docs)
    seal_png = SEAL_PATH.read_bytes() if SEAL_PATH.exists() else b""
    seal_img_tag = (
        f'<img class="cover-seal" src="data:image/png;base64,{base64.b64encode(seal_png).decode("ascii")}" alt="USeP Seal" />'
        if seal_png
        else ""
    )
    def make_cover(title_text: str) -> str:
        return f"""
    <div class="cover">
      <div class="cover-title">{html.escape(title_text)}</div>
      {seal_img_tag}
      <p class="cover-line">A Research Paper Presented to the Faculty of the</p>
      <p class="cover-line cover-bold">COLLEGE OF INFORMATION AND COMPUTING</p>
      <p class="cover-line">University of Southeastern Philippines Davao City</p>
      <hr class="cover-rule" />
      <p class="cover-line">In Partial Fulfillment of the Requirement for the Subject</p>
      <p class="cover-line cover-bold" style="margin:6pt 0;">{html.escape(COVER_SUBJECT)}</p>
      <p class="cover-line">Bachelor of Science in Computer Science</p>
      <p class="cover-line">Major in Data Science</p>
      <hr class="cover-rule" />
      <p class="cover-line cover-author">{html.escape(COVER_AUTHOR)}</p>
      <p class="cover-line">{html.escape(COVER_DATE)}</p>
    </div>
    """

    cover = make_cover(COVER_TITLE)
    test_cover = make_cover("TEST PLAN AND EXECUTED TEST REPORT: DSC OMS CORE-LITE")

    full_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>{DOC_CSS}</style>
<script src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"></script>
<script>
window.__mermaidReady = -1;
window.addEventListener('DOMContentLoaded', async () => {{
  mermaid.initialize({{ startOnLoad: false, theme: 'neutral', securityLevel: 'loose' }});
  const nodes = Array.from(document.querySelectorAll('.mermaid'));
  for (let i = 0; i < nodes.length; i++) {{
    await mermaid.run({{ nodes: [nodes[i]] }});
  }}
  window.__mermaidReady = nodes.length;
}});
</script>
</head>
<body>{cover}{sections}</body>
</html>"""

    demo_blocks = parse_md((DOCS / "05_LIVE_DEMO_GUIDE.md").read_text(encoding="utf-8"), [0])
    demo_html = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><style>{DOC_CSS}</style></head>
<body>{render_blocks_html(demo_blocks)}</body>
</html>"""

    test_report_html = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><style>{DOC_CSS}</style></head>
<body>{test_cover}<div>{render_blocks_html(parsed_docs[3])}</div></body>
</html>"""

    pdf_doc = EXPORTS / "DSC-OMS-CoreLite-Complete-Documentation.pdf"
    docx_doc = EXPORTS / "DSC-OMS-CoreLite-Complete-Documentation.docx"
    tex_doc = EXPORTS / "DSC-OMS-CoreLite-Complete-Documentation.tex"
    pdf_demo = EXPORTS / "DSC-OMS-CoreLite-Live-Demo-Guide.pdf"
    pdf_test = EXPORTS / "DSC-OMS-CoreLite-Test-Plan-and-Report.pdf"

    diagram_pngs: list[bytes] = []
    with tempfile.TemporaryDirectory() as tmp:
        html_path = Path(tmp) / "full.html"
        demo_path = Path(tmp) / "demo.html"
        test_path = Path(tmp) / "test_report.html"
        html_path.write_text(full_html, encoding="utf-8")
        demo_path.write_text(demo_html, encoding="utf-8")
        test_path.write_text(test_report_html, encoding="utf-8")

        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1100, "height": 900}, device_scale_factor=2)
            page.goto(html_path.as_uri(), wait_until="networkidle")
            page.wait_for_function("() => window.__mermaidReady >= 0", timeout=20000)
            count = page.evaluate("window.__mermaidReady")
            assert count == diag_counter[0], f"Expected {diag_counter[0]} diagrams, got {count}"
            assert page.locator('.mermaid .error-icon, .mermaid text:has-text("Syntax error")').count() == 0, "Mermaid syntax error"

            for idx in range(count):
                diagram_pngs.append(page.locator(f'.mermaid[data-diag-index="{idx}"] svg').first.screenshot(type="png"))

            page.emulate_media(media="print")
            page.pdf(
                path=str(pdf_doc),
                format="Letter",
                print_background=True,
                display_header_footer=True,
                header_template="<span></span>",
                footer_template='<div style="font-size:8.5pt;font-family:\'Times New Roman\',serif;width:100%;text-align:center;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
                margin={"top": "0.65in", "bottom": "0.65in", "left": "0.65in", "right": "0.65in"},
            )

            demo_page = browser.new_page()
            demo_page.goto(demo_path.as_uri(), wait_until="networkidle")
            demo_page.emulate_media(media="print")
            demo_page.pdf(
                path=str(pdf_demo),
                format="Letter",
                print_background=True,
                margin={"top": "0.65in", "bottom": "0.65in", "left": "0.65in", "right": "0.65in"},
            )

            test_page = browser.new_page(viewport={"width": 1100, "height": 900}, device_scale_factor=2)
            test_page.goto(test_path.as_uri(), wait_until="networkidle")
            test_page.emulate_media(media="print")
            test_page.pdf(
                path=str(pdf_test),
                format="Letter",
                print_background=True,
                display_header_footer=True,
                header_template="<span></span>",
                footer_template='<div style="font-size:8.5pt;font-family:\'Times New Roman\',serif;width:100%;text-align:center;">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
                margin={"top": "0.65in", "bottom": "0.65in", "left": "0.65in", "right": "0.65in"},
            )
            browser.close()

    build_docx(parsed_docs, diagram_pngs, seal_png, docx_doc)
    build_latex(parsed_docs, tex_doc)
    print(f"Rendered {len(diagram_pngs)} Mermaid diagrams with 0 errors.")
    print(f"PDF  -> {pdf_doc} ({pdf_doc.stat().st_size} bytes)")
    print(f"DOCX -> {docx_doc} ({docx_doc.stat().st_size} bytes)")
    print(f"TEX  -> {tex_doc} ({tex_doc.stat().st_size} bytes)")
    print(f"DEMO -> {pdf_demo} ({pdf_demo.stat().st_size} bytes)")
    print(f"TEST -> {pdf_test} ({pdf_test.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
