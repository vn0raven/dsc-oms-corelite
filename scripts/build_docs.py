"""Build CS 213 Core-Lite Complete Documentation (PDF & DOCX with rendered Crow's Foot ERDs)
and Live Demo Guide (PDF).

Usage (requires Playwright + Chromium):
  python scripts/build_docs.py
"""
from __future__ import annotations

from dataclasses import dataclass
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
.cover { page-break-after: always; padding-top: 1.2in; text-align: center; }
.cover h1 { font-size: 22pt; margin-bottom: 6pt; }
.cover .sub { font-size: 12pt; margin-bottom: 24pt; color: #222; }
.cover table, .toc table { width: 100%; border-collapse: collapse; margin: 16pt 0; text-align: left; }
h1 { font-size: 15pt; margin: 16pt 0 6pt; page-break-after: avoid; }
h2 { font-size: 12.5pt; margin: 13pt 0 5pt; page-break-after: avoid; }
h3 { font-size: 11pt; margin: 10pt 0 4pt; page-break-after: avoid; }
p { margin: 0 0 6pt; }
ul, ol { margin: 0 0 8pt 18pt; padding: 0; }
li { margin-bottom: 3pt; }
code { font-family: Consolas, monospace; font-size: 8.8pt; background: #f3f4f6; padding: 1pt 3pt; }
pre { background: #f3f4f6; border: 1px solid #d1d5db; padding: 8pt; font-size: 8.5pt; white-space: pre-wrap; }
table { width: 100%; border-collapse: collapse; margin: 8pt 0 12pt; font-size: 8.8pt; page-break-inside: auto; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
th, td { border: 1px solid #000; padding: 4pt 6pt; vertical-align: top; }
th { background: #e5e7eb; font-weight: bold; }
.section { page-break-before: always; }
.diagram-block { margin: 10pt 0 14pt; text-align: center; page-break-inside: avoid; }
.diagram-block svg { max-width: 100%; height: auto; }
.caption { font-size: 9pt; font-weight: bold; margin-top: 4pt; }
"""


def png_size(data: bytes) -> tuple[int, int]:
    w, h = struct.unpack(">II", data[16:24])
    return w, h


def strip_md(text: str) -> str:
    text = text.replace("<br>", " ")
    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1", text)
    return re.sub(r"[`*]", "", text)


def build_docx(parsed_docs: list[list[Block]], diagram_pngs: list[bytes], out_path: Path) -> None:
    ns_w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    body_xml: list[str] = []

    def p_xml(text: str, bold: bool = False, size_half_pt: int = 21, center: bool = False) -> str:
        jc = '<w:jc w:val="center"/>' if center else ""
        rpr = f'<w:rPr>{"<w:b/>" if bold else ""}<w:sz w:val="{size_half_pt}"/><w:szCs w:val="{size_half_pt}"/></w:rPr>'
        return f'<w:p><w:pPr>{jc}<w:spacing w:after="100"/></w:pPr><w:r>{rpr}<w:t xml:space="preserve">{xml_escape(strip_md(text))}</w:t></w:r></w:p>'

    body_xml.append(p_xml("DSC Operations Management System Core-Lite (DSC OMS Core-Lite)", bold=True, size_half_pt=32, center=True))
    body_xml.append(p_xml("CS 213 Database Management System (SA 3) · PostgreSQL 18 · November 29, 2026", size_half_pt=22, center=True))

    img_rels: list[tuple[str, bytes]] = []
    for idx, blocks in enumerate(parsed_docs):
        if idx > 0:
            body_xml.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
        for b in blocks:
            if b.kind == "heading":
                sz = 28 if b.level == 1 else 24 if b.level == 2 else 22
                body_xml.append(p_xml(str(b.data), bold=True, size_half_pt=sz))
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
                rows_xml = []
                for r_i, row in enumerate([td["headers"], *td["rows"]]):
                    cells = "".join(
                        f'<w:tc><w:tcPr><w:tcBorders><w:top w:val="single" w:sz="4" w:color="000000"/><w:left w:val="single" w:sz="4" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:color="000000"/><w:right w:val="single" w:sz="4" w:color="000000"/></w:tcBorders></w:tcPr>{p_xml(c, bold=(r_i == 0), size_half_pt=18)}</w:tc>'
                        for c in row
                    )
                    rows_xml.append(f"<w:tr>{cells}</w:tr>")
                body_xml.append(f'<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/></w:tblPr>{"".join(rows_xml)}</w:tbl>')
            elif b.kind == "mermaid" and 0 <= b.diagram_index < len(diagram_pngs):
                png = diagram_pngs[b.diagram_index]
                rid = f"rId{len(img_rels) + 1}"
                img_rels.append((rid, png))
                w_px, h_px = png_size(png)
                max_emu = 5900000
                cx = min(max_emu, w_px * 9525)
                cy = int(cx * (h_px / max(1, w_px)))
                body_xml.append(
                    f'<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">'
                    f'<wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{b.diagram_index + 1}" name="Diagram{b.diagram_index + 1}"/>'
                    f'<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
                    f'<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="d.png"/><pic:cNvPicPr/></pic:nvPicPr>'
                    f'<pic:blipFill><a:blip r:embed="{rid}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
                    f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
                    f'</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
                )
                cap = CAPTIONS[b.diagram_index] if b.diagram_index < len(CAPTIONS) else f"Figure {b.diagram_index + 1}"
                body_xml.append(p_xml(cap, bold=True, size_half_pt=18, center=True))

    doc_xml = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="{ns_w}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>{"".join(body_xml)}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body></w:document>'
    rels_items = "".join(
        f'<Relationship Id="{rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/diagram_{i + 1}.png"/>'
        for i, (rid, _) in enumerate(img_rels)
    )
    rels_xml = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels_items}</Relationships>'
    pkg_rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    content_types = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'

    with ZipFile(out_path, "w", ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", pkg_rels)
        zf.writestr("word/document.xml", doc_xml)
        zf.writestr("word/_rels/document.xml.rels", rels_xml)
        for i, (_, png) in enumerate(img_rels):
            zf.writestr(f"word/media/diagram_{i + 1}.png", png)


def main() -> None:
    EXPORTS.mkdir(parents=True, exist_ok=True)
    diag_counter = [0]
    parsed_docs = [parse_md(p.read_text(encoding="utf-8"), diag_counter) for p in INPUT_DOCS]

    sections = "\n".join(f'<section class="section">{render_blocks_html(blocks)}</section>' for blocks in parsed_docs)
    cover = """
    <div class="cover">
      <p><strong>CS 213 – DATABASE MANAGEMENT SYSTEM · SUMMATIVE ASSESSMENT 3</strong></p>
      <h1>DSC Operations Management System Core-Lite</h1>
      <p class="sub">Lean 11-Table PostgreSQL 18 Architecture, Three Crow's Foot ERDs, Data Dictionary &amp; Executed Test Report</p>
      <table>
        <tbody>
          <tr><th>Course &amp; Assessment</th><td>CS 213 – Database Management System (SA 3)</td></tr>
          <tr><th>Instructor</th><td>Prof. Ivy Kim D. Machica</td></tr>
          <tr><th>Application Root &amp; Version</th><td><code>dsc-oms-corelite/</code> (<code>v1.0.0</code>)</td></tr>
          <tr><th>Database Platform</th><td>PostgreSQL 18 (11 Tables, Least-Privilege Role <code>dsc_app</code>)</td></tr>
          <tr><th>Date</th><td>November 29, 2026</td></tr>
        </tbody>
      </table>
    </div>
    """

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

    pdf_doc = EXPORTS / "DSC-OMS-CoreLite-Complete-Documentation.pdf"
    docx_doc = EXPORTS / "DSC-OMS-CoreLite-Complete-Documentation.docx"
    pdf_demo = EXPORTS / "DSC-OMS-CoreLite-Live-Demo-Guide.pdf"

    diagram_pngs: list[bytes] = []
    with tempfile.TemporaryDirectory() as tmp:
        html_path = Path(tmp) / "full.html"
        demo_path = Path(tmp) / "demo.html"
        html_path.write_text(full_html, encoding="utf-8")
        demo_path.write_text(demo_html, encoding="utf-8")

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
            browser.close()

    build_docx(parsed_docs, diagram_pngs, docx_doc)
    print(f"Rendered {len(diagram_pngs)} Mermaid diagrams with 0 errors.")
    print(f"PDF  -> {pdf_doc} ({pdf_doc.stat().st_size} bytes)")
    print(f"DOCX -> {docx_doc} ({docx_doc.stat().st_size} bytes)")
    print(f"DEMO -> {pdf_demo} ({pdf_demo.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
