# -*- coding: utf-8 -*-
"""
Сборка справочника «Эон Света» из PDF.

Скрипт читает методичку, разбирает её на структурные блоки
(заголовки, абзацы, списки, таблицы, команды, формулы),
создаёт markdown-файлы в docs/ и данные для HTML-справочника
public/data/site-data.js. Страницы public/ статические: скрипт их не пересобирает.

Запуск:
    python tools/build_docs.py
    python tools/build_docs.py --pdf "путь/к/файлу.pdf"

Требуется PyMuPDF:  pip install pymupdf
"""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

try:
    import pymupdf
except ImportError:  # pragma: no cover
    print("Нужен PyMuPDF: pip install pymupdf", file=sys.stderr)
    raise

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PDF = ROOT / "Эон Света. Методичка Игрока. Редакция от 05.12.26.pdf"
DOCS_DIR = ROOT / "docs"
PUBLIC_DIR = ROOT / "public"
SITE_DATA_FILE = PUBLIC_DIR / "data" / "site-data.js"
PDF_FILE = PUBLIC_DIR / "files" / "methodology.pdf"

ZERO_WIDTH = "\u200b\u200c\u200d\ufeff"
DASHES = "\u2014\u2013"

# ---------------------------------------------------------------------------
# Модель данных
# ---------------------------------------------------------------------------


@dataclass
class Run:
    text: str
    style: str = "plain"  # plain | mono | bold


@dataclass
class Block:
    kind: str  # p | ul | ol | table | formula | code
    runs: list[Run] = field(default_factory=list)
    items: list[list[Run]] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)
    header: list[str] = field(default_factory=list)
    page: int = 0

    def plain(self) -> str:
        if self.kind in ("p", "formula", "code"):
            return "".join(r.text for r in self.runs)
        if self.kind in ("ul", "ol"):
            return " ".join("".join(r.text for r in item) for item in self.items)
        return " ".join(" ".join(row) for row in self.rows)


@dataclass
class Section:
    title: str
    blocks: list[Block] = field(default_factory=list)
    page: int = 0


@dataclass
class Chapter:
    num: str
    title: str
    part: int
    page: int
    sections: list[Section] = field(default_factory=list)
    slug: str = ""
    folder: str = ""
    filename: str = ""
    page_end: int = 0

    def all_text(self) -> str:
        parts = []
        for s in self.sections:
            if s.title:
                parts.append(s.title)
            for b in s.blocks:
                parts.append(b.plain())
        return "\n".join(parts)


# ---------------------------------------------------------------------------
# Утилиты текста
# ---------------------------------------------------------------------------


def clean(text: str) -> str:
    for ch in ZERO_WIDTH:
        text = text.replace(ch, "")
    text = text.replace("\u00a0", " ").replace("\u00ad", "")
    text = text.replace("\u2028", " ").replace("\u2029", " ")
    text = re.sub(r"[ \t]+", " ", text)
    return text.strip()


def is_atlas_index_block(block: "Block", titles: set[str]) -> bool:
    """Строка «Раздел / Раздел / …», дублирующая оглавление атласа."""
    parts = [p.strip() for p in clean(block.plain()).split(" / ")]
    return len(parts) > 1 and all(p in titles for p in parts if p)


def close_gaps(text: str) -> str:
    """Убирает лишние пробелы, появившиеся при склейке строк PDF."""
    text = re.sub(r"[ \t]{2,}", " ", text)
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = re.sub(r"([(\[«])\s+", r"\1", text)
    text = re.sub(r"\s+([)\]»])", r"\1", text)
    return text.strip()


def runs_text(runs: Iterable[Run]) -> str:
    return close_gaps("".join(r.text for r in runs))


def merge_adjacent_runs(runs: list[Run]) -> list[Run]:
    out: list[Run] = []
    for run in runs:
        if not run.text:
            continue
        if out and out[-1].style == run.style:
            out[-1].text += run.text
        else:
            out.append(Run(run.text, run.style))
    return out


def append_runs(runs: list[Run], extra: list[Run]) -> list[Run]:
    """Приклеивает продолжение строки, добавляя пробел только при необходимости."""
    if not extra:
        return runs
    if (
        runs
        and runs[-1].text
        and not runs[-1].text.endswith(" ")
        and not extra[0].text.startswith(" ")
    ):
        # Перенос по дефису внутри слова склеивается без пробела.
        glued = runs[-1].text.endswith("-") and extra[0].text[:1].islower()
        if not glued:
            runs.append(Run(" "))
    runs.extend(extra)
    return merge_adjacent_runs(runs)


# ---------------------------------------------------------------------------
# Разбор PDF
# ---------------------------------------------------------------------------


def bbox_area(b: tuple[float, float, float, float]) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def overlap_ratio(
    inner: tuple[float, float, float, float],
    outer: tuple[float, float, float, float],
) -> float:
    x0, y0 = max(inner[0], outer[0]), max(inner[1], outer[1])
    x1, y1 = min(inner[2], outer[2]), min(inner[3], outer[3])
    if x1 <= x0 or y1 <= y0:
        return 0.0
    return (x1 - x0) * (y1 - y0) / max(1.0, bbox_area(inner))


def classify_line(line: dict) -> str:
    """Возвращает стиль строки: h1, h2 или body."""
    styles = []
    for span in line["spans"]:
        if not span["text"].strip():
            continue
        bold = "Bold" in span["font"] or bool(span["flags"] & 16)
        styles.append((round(span["size"], 1), bold))
    if not styles:
        return "empty"
    if any(bold and 17.0 <= size <= 19.0 for size, bold in styles):
        return "h1"
    if any(bold and 12.5 <= size <= 13.5 for size, bold in styles):
        return "h2"
    return "body"


def line_runs(line: dict) -> list[Run]:
    runs: list[Run] = []
    for span in line["spans"]:
        text = span["text"]
        if not text:
            continue
        for ch in ZERO_WIDTH:
            text = text.replace(ch, "")
        text = text.replace("\u00a0", " ").replace("\n", " ").replace("\r", " ")
        if not text:
            continue
        font = span["font"]
        if "RobotoMono" in font:
            style = "mono"
        elif "Bold" in font or (span["flags"] & 16):
            style = "bold"
        else:
            style = "plain"
        if style == "mono":
            # Команды не должны разрываться пробелами по краям.
            text = text.strip()
            if not text:
                continue
        runs.append(Run(text, style))
    # Прижимаем пробелы к обычному тексту, чтобы код не «прилипал».
    for i, run in enumerate(runs):
        if run.style == "mono":
            if i > 0 and runs[i - 1].style != "mono" and not runs[i - 1].text.endswith(" "):
                runs[i - 1].text += " "
            if (
                i + 1 < len(runs)
                and runs[i + 1].style != "mono"
                and not runs[i + 1].text.startswith(" ")
                and runs[i + 1].text
            ):
                runs[i + 1].text = " " + runs[i + 1].text
    return runs


def line_text(line: dict) -> str:
    return "".join(span["text"] for span in line["spans"])


def make_text_block(lines: list[dict], page: int) -> list[Block]:
    """Превращает блок PyMuPDF в абзац, список или код."""
    blocks: list[Block] = []
    if not lines:
        return blocks

    # Разбиваем строки на логические абзацы и пункты списков.
    # Группа: (kind, items), где items — список пунктов; у абзаца он один.
    groups: list[tuple[str, list[list[dict]]]] = []
    item_re = re.compile(r"^\s*\d{1,2}\.\s?")
    bullet_re = re.compile(r"^\s*[•◦▪‣]\s+")
    for line in lines:
        text = clean(line_text(line))
        if not text:
            continue
        if bullet_re.match(text):
            if groups and groups[-1][0] == "ul":
                groups[-1][1].append([line])
            else:
                groups.append(("ul", [[line]]))
        elif item_re.match(text) and "\u200b" in line_text(line):
            if groups and groups[-1][0] == "ol":
                groups[-1][1].append([line])
            else:
                groups.append(("ol", [[line]]))
        elif groups:
            # Продолжение текущего абзаца или последнего пункта списка.
            groups[-1][1][-1].append(line)
        else:
            groups.append(("p", [[line]]))

    def join_lines(group: list[dict]) -> list[Run]:
        runs: list[Run] = []
        for line in group:
            runs = append_runs(runs, line_runs(line))
        return runs

    # Строки одного абзаца (или пункта) склеиваем.
    for kind, items in groups:
        if kind in ("ul", "ol"):
            item_runs: list[list[Run]] = []
            for item in items:
                runs = join_lines(item)
                if runs:
                    if kind == "ul":
                        runs[0].text = re.sub(r"^\s*[•◦▪‣]\s+", "", runs[0].text)
                    else:
                        runs[0].text = re.sub(r"^\s*\d{1,2}\.\s?", "", runs[0].text)
                item_runs.append(runs)
            blocks.append(Block(kind=kind, items=item_runs, page=page))
        else:
            blocks.append(Block(kind="p", runs=join_lines(items[0]), page=page))
    return blocks


def extract_table(tab: Any, page: int) -> list[Block]:
    """Извлекает таблицу; при необходимости делит её по вложенным заголовкам."""
    try:
        rows = tab.extract()
    except Exception:
        return []
    if not rows:
        return []

    norm_rows: list[list[str]] = []
    for row in rows:
        norm_rows.append([clean(c) if c is not None else "" for c in row])

    # Убираем полностью пустые колонки и строки.
    if norm_rows:
        width = max(len(r) for r in norm_rows)
        for r in norm_rows:
            r.extend([""] * (width - len(r)))
        keep = [i for i in range(width) if any(r[i] for r in norm_rows)]
        norm_rows = [[r[i] for i in keep] for r in norm_rows]
    norm_rows = [r for r in norm_rows if any(c for c in r)]
    if not norm_rows:
        return []

    # Таблица может содержать заголовок следующей таблицы внутри себя.
    chunks: list[list[list[str]]] = []
    current: list[list[str]] = []
    for idx, row in enumerate(norm_rows):
        first = row[0].lower() if row else ""
        if idx > 0 and current and first.startswith("направление "):
            chunks.append(current)
            current = [row]
        else:
            current.append(row)
    if current:
        chunks.append(current)

    blocks: list[Block] = []
    for chunk in chunks:
        if not chunk:
            continue
        header = chunk[0]
        data = chunk[1:]
        if not data:
            continue
        blocks.append(Block(kind="table", header=header, rows=data, page=page))
    return blocks


def page_sort_key(el: Any) -> tuple[float, float]:
    return (round(el["bbox"][1], 1), round(el["bbox"][0], 1))


def extract_pages(doc: pymupdf.Document) -> list[list[dict]]:
    pages: list[list[dict]] = []
    for pno in range(doc.page_count):
        page = doc[pno]
        pnum = pno + 1
        elements: list[dict] = []

        tables = page.find_tables().tables
        table_boxes = [t.bbox for t in tables]
        for tab in tables:
            for block in extract_table(tab, pnum):
                elements.append(
                    {"type": "block", "bbox": tab.bbox, "block": block, "page": pnum}
                )

        for raw in page.get_text("dict")["blocks"]:
            if raw.get("type") != 0:
                continue
            bbox = raw["bbox"]
            lines = raw.get("lines", [])
            text = clean("".join(line_text(l) for l in lines))
            if not text:
                continue
            # Колонтитулы.
            if bbox[3] <= 40:
                continue
            if bbox[1] >= 775 and "Редакция" in text:
                continue
            # Текст внутри таблицы уже извлечён через find_tables.
            if any(overlap_ratio(bbox, tb) > 0.55 for tb in table_boxes):
                continue

            kinds = {classify_line(l) for l in lines}
            if "h1" in kinds:
                hline = next(l for l in lines if classify_line(l) == "h1")
                elements.append(
                    {
                        "type": "h1",
                        "bbox": bbox,
                        "text": clean(line_text(hline)),
                        "page": pnum,
                    }
                )
                continue
            if "h2" in kinds:
                hline = next(l for l in lines if classify_line(l) == "h2")
                elements.append(
                    {
                        "type": "h2",
                        "bbox": bbox,
                        "text": clean(line_text(hline)),
                        "page": pnum,
                    }
                )
                continue

            body_lines = [l for l in lines if clean(line_text(l))]
            for block in make_text_block(body_lines, pnum):
                elements.append(
                    {"type": "block", "bbox": bbox, "block": block, "page": pnum}
                )

        elements.sort(key=page_sort_key)
        pages.append(elements)
    return pages


def merge_tight_blocks(pages: list[list[dict]]) -> list[list[dict]]:
    """Склеивает блоки, разрезанные PDF на одной странице по строке."""
    for elements in pages:
        merged: list[dict] = []
        for el in elements:
            if merged and el["type"] == "block":
                prev = merged[-1]
                if prev["type"] == "block":
                    gap = el["bbox"][1] - prev["bbox"][3]
                    width = min(
                        prev["bbox"][2] - prev["bbox"][0],
                        el["bbox"][2] - el["bbox"][0],
                    )
                    overlap = min(prev["bbox"][2], el["bbox"][2]) - max(
                        prev["bbox"][0], el["bbox"][0]
                    )
                    same_column = width > 0 and overlap > 0.6 * width
                    pk = prev["block"].kind
                    ek = el["block"].kind
                    if same_column and 0 <= gap <= 3.0:
                        if pk in ("p", "code", "formula") and ek in ("p", "code", "formula"):
                            prev["block"].runs = append_runs(
                                prev["block"].runs, el["block"].runs
                            )
                            prev["bbox"] = (
                                prev["bbox"][0],
                                prev["bbox"][1],
                                max(prev["bbox"][2], el["bbox"][2]),
                                max(prev["bbox"][3], el["bbox"][3]),
                            )
                            continue
                        if pk in ("ul", "ol") and ek == "p" and prev["block"].items:
                            prev["block"].items[-1] = append_runs(
                                prev["block"].items[-1], el["block"].runs
                            )
                            prev["bbox"] = (
                                prev["bbox"][0],
                                prev["bbox"][1],
                                max(prev["bbox"][2], el["bbox"][2]),
                                max(prev["bbox"][3], el["bbox"][3]),
                            )
                            continue
            merged.append(el)
        elements[:] = merged
    return pages


# ---------------------------------------------------------------------------
# Склейка разрывов между страницами
# ---------------------------------------------------------------------------


def normalize_header(header: list[str]) -> list[str]:
    return [clean(c).lower().replace("\n", " ") for c in header]


def merge_flow(pages: list[list[dict]]) -> list[dict]:
    flow: list[dict] = []
    for pnum, elements in enumerate(pages, start=1):
        first = True
        for el in elements:
            # Склейка таблицы, разорванной переходом на новую страницу.
            if el["type"] == "block" and el["block"].kind == "table" and first:
                prev = flow[-1] if flow else None
                if (
                    prev
                    and prev["type"] == "block"
                    and prev["block"].kind == "table"
                    and prev["page"] == pnum - 1
                    and prev["bbox"][3] > 735
                    and el["bbox"][1] < 70
                    and len(prev["block"].header) == len(el["block"].header)
                    and normalize_header(prev["block"].header)
                    == normalize_header(el["block"].header)
                ):
                    prev["block"].rows.extend(el["block"].rows)
                    first = False
                    continue

            # Склейка списка, разорванного переходом на новую страницу.
            if el["type"] == "block" and el["block"].kind in ("ul", "ol") and first:
                prev = flow[-1] if flow else None
                if (
                    prev
                    and prev["type"] == "block"
                    and prev["block"].kind == el["block"].kind
                    and prev["page"] == pnum - 1
                    and prev["bbox"][3] > 700
                    and el["bbox"][1] < 70
                ):
                    prev["block"].items.extend(el["block"].items)
                    first = False
                    continue

            # Склейка абзаца, разорванного переходом на новую страницу.
            if el["type"] == "block" and el["block"].kind in ("p", "formula", "code") and first:
                prev = flow[-1] if flow else None
                if (
                    prev
                    and prev["type"] == "block"
                    and prev["block"].kind == el["block"].kind
                    and prev["page"] == pnum - 1
                    and el["bbox"][1] < 70
                    and prev["bbox"][3] > 735
                ):
                    prev_text = runs_text(prev["block"].runs)
                    next_text = runs_text(el["block"].runs)
                    if prev_text and next_text:
                        if not re.search(r"[.!?…:;»)]$", prev_text) or next_text[:1].islower():
                            prev["block"].runs = append_runs(
                                prev["block"].runs, el["block"].runs
                            )
                            first = False
                            continue

            flow.append(el)
            first = False
    return flow


# ---------------------------------------------------------------------------
# Сборка глав
# ---------------------------------------------------------------------------

PART_TITLES = {
    1: "Персонаж и развитие",
    2: "Мирные занятия и общество",
    3: "Боевая система",
    4: "Разборы и справочники",
    5: "Атлас ресурсов",
}

PART_FOLDERS = {
    1: "01-персонаж-и-развитие",
    2: "02-мирные-занятия-и-общество",
    3: "03-боевая-система",
    4: "04-разборы-и-справочники",
    5: "05-атлас-ресурсов",
}

PART_INTROS = {
    1: "Создание Светоча, атрибуты, навыки, здоровье, путешествия и инвентарь.",
    2: "Добыча, ремесло, печати, жильё, торговля, задания и жизнь в цивиллах.",
    3: "Ходы и очки действия, атаки, защита, печати, эффекты, смерть и завершение боя.",
    4: "Разборы ситуаций, справочник ветвей атрибутов, ранги и быстрые памятки.",
    5: "Атлас добычи: печати, ядра, охота, собирательство, руда, рыбалка и таблицы.",
}


def part_for(num: int | None) -> int:
    if num is None:
        return 5
    if num <= 7:
        return 1
    if num <= 19:
        return 2
    if num <= 30:
        return 3
    return 4


def slugify(text: str, max_len: int = 60) -> str:
    text = text.lower()
    text = text.replace("ё", "е")
    text = re.sub(r"[^a-zа-я0-9]+", "-", text)
    text = re.sub(r"-{2,}", "-", text).strip("-")
    return text[:max_len].rstrip("-")


def build_chapters(flow: list[dict]) -> tuple[list[Chapter], list[Section]]:
    chapters: list[Chapter] = []
    intro_sections: list[Section] = []
    current: Chapter | None = None
    section: Section | None = None
    mode = "cover"  # cover | intro | toc | chapters

    for el in flow:
        if el["type"] == "h1":
            title = clean(el["text"])
            if el["page"] == 1 and title.upper().startswith("ЭОН СВЕТА"):
                mode = "cover"
                continue
            if title.lower().startswith("содержание"):
                mode = "toc"
                current = None
                section = None
                continue
            mode = "chapters"
            m = re.match(r"^(\d+)\.\s*(.+)$", title)
            if m:
                num = m.group(1)
                name = clean(m.group(2))
                part = part_for(int(num))
            else:
                num = ""
                name = title
                part = 5
            current = Chapter(num=num, title=name, part=part, page=el["page"])
            chapters.append(current)
            section = None
            continue

        if mode == "toc":
            continue

        if mode == "cover":
            if el["type"] == "h2":
                # «Как пользоваться» на обложке — вводный раздел.
                mode = "intro"
                section = Section(title=clean(el["text"]), page=el["page"])
                intro_sections.append(section)
            continue

        if mode == "intro":
            if el["type"] == "h2":
                section = Section(title=clean(el["text"]), page=el["page"])
                intro_sections.append(section)
            elif el["type"] == "block" and section is not None:
                if el["block"].plain().startswith("Редакция"):
                    continue
                section.blocks.append(el["block"])
            continue

        # mode == chapters
        if el["type"] == "h2":
            if current is None:
                continue
            section = Section(title=clean(el["text"]), page=el["page"])
            current.sections.append(section)
            continue

        block: Block = el["block"]
        if current is None:
            continue
        if section is None:
            section = Section(title="", page=el["page"])
            current.sections.append(section)
        section.blocks.append(block)

    # Присваиваем номера страниц конца главы.
    for i, ch in enumerate(chapters):
        nxt = chapters[i + 1] if i + 1 < len(chapters) else None
        ch.page_end = (nxt.page - 1) if nxt else 76
        if ch.num:
            ch.slug = f"{int(ch.num):02d}-{slugify(ch.title)}"
        else:
            ch.slug = slugify(ch.title)
        ch.folder = PART_FOLDERS[ch.part]
        ch.filename = ch.slug + ".md"
    return chapters, intro_sections


# ---------------------------------------------------------------------------
# Markdown
# ---------------------------------------------------------------------------


def md_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("*", "\\*").replace("_", "\\_")


def runs_to_md(runs: list[Run]) -> str:
    out: list[str] = []
    for run in runs:
        text = run.text
        if run.style == "mono":
            text = text.strip()
            if not text:
                continue
            fence = "`"
            while fence in text:
                fence += "`"
            out.append(f"{fence}{text}{fence}")
        elif run.style == "bold":
            text = md_escape(text)
            if text.strip():
                out.append(f"**{text.strip()}**")
        else:
            out.append(md_escape(text))
    result = close_gaps("".join(out))
    result = re.sub(r"\*\*\s*\*\*", "", result)
    return result


def cell_to_md(cell: str) -> str:
    cell = cell.strip()
    if not cell:
        return ""
    lines = [clean(x) for x in cell.split("\n") if clean(x)]
    joined = ""
    for line in lines:
        if not joined:
            joined = line
        elif joined.endswith("-") and line[:1].islower():
            joined += line
        elif joined.endswith((",", ";", "/", "→", "—", "–")) or line[:1].islower():
            joined += " " + line
        else:
            joined += "<br>" + line
    if re.fullmatch(r"/[^\s]+", joined):
        return f"`{joined}`"
    return md_escape(joined).replace("\\|", "|")


def table_to_md(block: Block) -> str:
    header = [cell_to_md(c) or " " for c in block.header]
    rows = [[cell_to_md(c) for c in row] for row in block.rows]
    lines = ["| " + " | ".join(header) + " |"]
    lines.append("| " + " | ".join("---" for _ in header) + " |")
    for row in rows:
        row = row + [""] * (len(header) - len(row))
        lines.append("| " + " | ".join(c.replace("|", "\\|") for c in row[: len(header)]) + " |")
    return "\n".join(lines)


def block_to_md(block: Block) -> str:
    if block.kind == "p":
        return runs_to_md(block.runs)
    if block.kind == "formula":
        return "> **Формула.** " + runs_to_md(block.runs)
    if block.kind == "code":
        return "```\n" + runs_text(block.runs) + "\n```"
    if block.kind == "ul":
        return "\n".join("- " + runs_to_md(item) for item in block.items)
    if block.kind == "ol":
        return "\n".join(
            f"{i}. " + runs_to_md(item) for i, item in enumerate(block.items, 1)
        )
    if block.kind == "table":
        return table_to_md(block)
    return ""


def page_range(start: int, end: int) -> str:
    if not start:
        return ""
    if not end or end <= start:
        return str(start)
    return f"{start}–{end}"


def chapter_to_md(ch: Chapter) -> str:
    parts = [f"# {ch.num + '. ' if ch.num else ''}{ch.title}", ""]
    if ch.page:
        parts.append(f"*Страницы PDF: {page_range(ch.page, ch.page_end)}*")
        parts.append("")
    for section in ch.sections:
        if section.title:
            parts.append(f"## {section.title}")
            parts.append("")
        for block in section.blocks:
            text = block_to_md(block)
            if not text:
                continue
            parts.append(text)
            parts.append("")
    return "\n".join(parts).rstrip() + "\n"


def render_site_data(chapters: list[Chapter], intro_sections: list[Section]) -> str:
    data_parts = []
    data_chapters = []

    intro = Chapter(num="", title="Как пользоваться методичкой", part=0, page=1)
    intro.sections = intro_sections
    intro.page_end = 1

    all_chapters = [intro] + chapters

    for ch in all_chapters:
        if ch is intro:
            ch.site_id = "intro"  # type: ignore[attr-defined]
        elif ch.num:
            ch.site_id = f"ch{int(ch.num):02d}"  # type: ignore[attr-defined]
        else:
            ch.site_id = "atlas"  # type: ignore[attr-defined]

    for part_id in range(1, 6):
        data_parts.append({"id": part_id, "title": PART_TITLES[part_id]})
    data_parts.insert(0, {"id": 0, "title": "Введение"})

    for ch in all_chapters:
        cid = ch.site_id  # type: ignore[attr-defined]
        sections = []
        for si, sec in enumerate(ch.sections):
            sections.append(
                {
                    "id": f"{cid}-s{si}",
                    "title": sec.title,
                    "blocks": [block_to_json(b) for b in sec.blocks],
                }
            )
        data_chapters.append(
            {
                "id": cid,
                "num": ch.num,
                "title": ch.title,
                "part": ch.part,
                "page": ch.page,
                "pageEnd": ch.page_end,
                "sections": sections,
            }
        )

    data = {"parts": data_parts, "chapters": data_chapters}
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    payload = payload.replace("</", "<\\/")
    return (
        "/* Сгенерировано tools/build_docs.py из PDF. Не редактируйте вручную. */\n"
        f"window.EON_DATA = {payload};\n"
    )


def block_to_json(block: Block) -> dict:
    if block.kind in ("p", "formula", "code"):
        return {"kind": block.kind, "runs": [{"text": r.text, "style": r.style} for r in block.runs]}
    if block.kind in ("ul", "ol"):
        return {
            "kind": block.kind,
            "items": [[{"text": r.text, "style": r.style} for r in item] for item in block.items],
        }
    if block.kind == "table":
        return {"kind": "table", "header": block.header, "rows": block.rows}
    return {"kind": "p", "runs": []}


# ---------------------------------------------------------------------------
# Основной сценарий
# ---------------------------------------------------------------------------


def write_docs(chapters: list[Chapter], intro_sections: list[Section]) -> None:
    if DOCS_DIR.exists():
        shutil.rmtree(DOCS_DIR)
    DOCS_DIR.mkdir(parents=True)

    # Вводный раздел.
    if intro_sections:
        intro = ["# Как пользоваться", "", f"*Страницы PDF: 1*", ""]
        for sec in intro_sections:
            for block in sec.blocks:
                text = block_to_md(block)
                if text:
                    intro.append(text)
                    intro.append("")
        (DOCS_DIR / "00-введение.md").write_text("\n".join(intro).rstrip() + "\n", encoding="utf-8")

    for ch in chapters:
        if not ch.num:
            continue
        folder = DOCS_DIR / ch.folder
        folder.mkdir(exist_ok=True)
        (folder / ch.filename).write_text(chapter_to_md(ch), encoding="utf-8")

    atlas = next((c for c in chapters if not c.num and c.title.lower().startswith("атлас")), None)
    if atlas:
        folder = DOCS_DIR / PART_FOLDERS[5]
        folder.mkdir(exist_ok=True)
        overview = [
            "# Атлас ресурсов",
            "",
            f"*Страницы PDF: {page_range(atlas.page, atlas.page_end)}*",
            "",
        ]
        titled = [(i, s) for i, s in enumerate(atlas.sections) if s.title]
        for pos, (si, sec) in enumerate(titled):
            next_sec = titled[pos + 1][1] if pos + 1 < len(titled) else None
            if next_sec and next_sec.page > sec.page:
                end = next_sec.page - 1
            elif next_sec:
                end = sec.page
            else:
                end = atlas.page_end
            fname = f"{pos + 1:02d}-{slugify(sec.title)}.md"
            overview.append(f"- [{sec.title}]({fname}) — стр. {page_range(sec.page, end)}")
            body = [
                f"# {sec.title}",
                "",
                f"*Атлас ресурсов · страницы PDF: {page_range(sec.page, end)}*",
                "",
            ]
            for block in sec.blocks:
                text = block_to_md(block)
                if text:
                    body.append(text)
                    body.append("")
            (folder / fname).write_text("\n".join(body).rstrip() + "\n", encoding="utf-8")

        # Вступление атласа — в обзорный README.
        intro_blocks = [
            b for s in atlas.sections if not s.title for b in s.blocks
        ]
        if intro_blocks:
            overview.append("")
            section_titles = {sec.title for _, sec in titled}
            for block in intro_blocks:
                text = block_to_md(block)
                if not text:
                    continue
                # Строку-перечисление разделов атласа заменяет оглавление выше.
                parts = [p.strip() for p in clean(block.plain()).split(" / ")]
                if len(parts) > 1 and all(p in section_titles for p in parts if p):
                    continue
                overview.append(text)
                overview.append("")
        (folder / "README.md").write_text("\n".join(overview).rstrip() + "\n", encoding="utf-8")

    # README в каждой папке.
    for part_id in range(1, 6):
        folder = DOCS_DIR / PART_FOLDERS[part_id]
        folder.mkdir(exist_ok=True)
        if part_id == 5 and atlas:
            continue
        chapters_here = [c for c in chapters if c.part == part_id and c.num]
        lines = [f"# {PART_TITLES[part_id]}", "", PART_INTROS[part_id], ""]
        for ch in chapters_here:
            lines.append(
                f"- [{ch.num}. {ch.title}]({ch.filename}) — стр. {page_range(ch.page, ch.page_end)}"
            )
        lines.append("")
        (folder / "README.md").write_text("\n".join(lines), encoding="utf-8")

    # Общее оглавление docs/.
    index = [
        "# Эон Света — оглавление",
        "",
        "Методичка игрока, разложенная по главам. Начните с введения или выберите нужный раздел.",
        "",
        "- [Как пользоваться методичкой](00-введение.md)",
        "",
    ]
    for part_id in range(1, 6):
        index.append(f"## {PART_TITLES[part_id]}")
        index.append("")
        for ch in chapters:
            if ch.part == part_id and ch.num:
                index.append(
                    f"- [{ch.num}. {ch.title}]({PART_FOLDERS[part_id]}/{ch.filename}) — стр. {page_range(ch.page, ch.page_end)}"
                )
        if part_id == 5 and atlas:
            index.append(
                f"- [Атлас ресурсов]({PART_FOLDERS[5]}/README.md) — стр. {page_range(atlas.page, atlas.page_end)}"
            )
        index.append("")
    (DOCS_DIR / "README.md").write_text("\n".join(index), encoding="utf-8")


def write_root_readme(chapters: list[Chapter]) -> None:
    lines = [
        "# Эон Света — методичка игрока",
        "",
        "Разбитая на разделы методичка игрока (редакция от 5 декабря 2026 года).",
        "Исходник: `Эон Света. Методичка Игрока. Редакция от 05.12.26.pdf`.",
        "",
        "## Как читать",
        "",
        "[Как пользоваться методичкой](docs/00-введение.md) — краткая инструкция, с чего начать.",
        "",
        "Материал разложен по пяти папкам — от создания персонажа до боевой системы и справочников:",
        "",
    ]
    for part_id in range(1, 6):
        lines.append(f"- **{PART_TITLES[part_id]}** — `docs/{PART_FOLDERS[part_id]}/`")
    lines += [
        "",
        "В каждой папке есть `README.md` со списком глав. Каждая глава — отдельный файл.",
        "",
        "Полное оглавление: [docs/README.md](docs/README.md).",
        "",
        "## Оглавление",
        "",
    ]
    for part_id in range(1, 6):
        lines.append(f"### {PART_TITLES[part_id]}")
        lines.append("")
        for ch in chapters:
            if ch.part == part_id and ch.num:
                lines.append(
                    f"- [{ch.num}. {ch.title}](docs/{PART_FOLDERS[part_id]}/{ch.filename}) — стр. {page_range(ch.page, ch.page_end)}"
                )
        if part_id == 5:
            lines.append(f"- [Атлас ресурсов](docs/{PART_FOLDERS[5]}/README.md)")
        lines.append("")
    lines += [
        "## Сайт",
        "",
        "Готовый сайт лежит в `public/`:",
        "",
        "- `public/index.html` — HTML-справочник с поиском по всему тексту (`Ctrl+K`), тёмной темой и навигацией по главам;",
        "- `public/checklist.html` — интерактивный чек-лист рецептов;",
        "- `public/showoff.html` — отдельная страница (без чек-листа): вставка текста со списком инвентаря/сундуков (100+ строк), предпросмотр и сохранение/копирование списка одной картинкой (WebP, при необходимости PNG).",
        "- `public/css/` — общая палитра `theme.css` и стили страниц `site.css`, `checklist.css`;",
        "- `public/js/core/` — общие модули темы (`theme.js`) и утилит (`util.js`);",
        "- `public/js/site/` — поиск и интерфейс справочника;",
        "- `public/js/checklist/` — конфигурация, разбор атласа ресурсов (`atlas.js`), разбор рецептов, хранилище и интерфейс чек-листа;",
        "- `public/data/site-data.js` — данные методички (`window.EON_DATA`), включая атлас ресурсов для чек-листа;",
        "- `public/files/methodology.pdf` — копия исходного PDF для ссылки «Открыть PDF».",
        "",
        "Откройте `public/index.html` в браузере — сайт работает без интернета и без локального сервера.",
        "Опубликованная версия: [majanames.github.io/LightEon](https://majanames.github.io/LightEon/)",
        "(репозиторий: [MaJaNames/LightEon](https://github.com/MaJaNames/LightEon)).",
        "Для GitHub Pages папку `public/` публикует workflow `.github/workflows/pages.yml`.",
        "",
        "## Чек-лист рецептов",
        "",
        "Интерактивный чек-лист: `public/checklist.html`. Вставьте рецепты в формате игры —",
        "приложение разберёт состав и сохранит, сколько ресурсов уже собрано.",
        "Иконки и эмодзи вида `:text:` или `<:text:id>` можно не удалять: они отбрасываются",
        "автоматически, а строки эфира и ингредиентов распознаются и без них.",
        "Эмодзи-монета перед категорией задаёт редкость ресурса: `:Leaf_Coin:` — Д (Дерево),",
        "`:Bronze_Coin:` — Б (Бронза), `:Silver_Coin:` — С (Серебро), `:Gold_Coin:` — З (Золото),",
        "`:Sky_Coin:` — Н (Небо). Редкость показывается рядом с названием ресурса.",
        "В карточке рецепта можно задать количество изделий и бонус создания: состав",
        "пересчитывается автоматически (`база × количество × (1 + бонус/100)`,",
        "округление вверх по каждой позиции).",
        "Вкладка «Инвентарь» показывает все ресурсы из «Атласа ресурсов» справочника",
        "(«Охота», «Собирательство», «Добыча руды», «Рыбалка», «Пустые печати и символы»,",
        "«Ядра существ») и ресурсы ваших рецептов вне атласа. В строке ресурса видны занятие,",
        "редкость, места добычи, шанс, «До, шт.», запас, текущее количество в инвентаре и рецепты,",
        "где ресурс нужен, — по ссылке можно перейти к рецепту. Ресурсы, встречающиеся в",
        "нескольких редкостях, показаны отдельной строкой на каждую редкость. Доступны поиск",
        "по названию, локации, занятию, редкости и рецептам, фильтры по занятию, а также",
        "мультифильтры по редкости и локациям («любой из выбранных» внутри фильтра, «и» между",
        "фильтрами) и «Скрыть с достаточным количеством». При выборе одной или нескольких",
        "локаций ресурсы, добываемые в них, показываются отдельным блоком с подсветкой",
        "совпавших локаций, а ресурсы, доступные во всех локациях, — отдельным блоком с",
        "пометкой «Все локации». Иконка в «Инвентаре» зависит от занятия: все ресурсы",
        "одной группы («Охота», «Собирательство» и т. д.) показываются с иконкой занятия.",
        "Запас общий для всех рецептов: количество вводится один раз и",
        "используется везде; всё, что больше нужного (100%), считается подходящим.",
        "Данные атласа берутся из `public/data/site-data.js`, поэтому после пересборки",
        "справочника список ресурсов обновляется автоматически.",
        "Вкладка «Сводка ресурсов» суммирует потребности по всем рецептам, по незавершённым",
        "или только по отмеченным «В сводку»; ресурсы сгруппированы по категориям.",
        "Количество можно редактировать прямо в строке сводки — оно станет общим запасом.",
        "Кнопка «Копировать список» в сводке копирует видимые ресурсы с количествами",
        "(с учётом выбранного фильтра, поиска и «Скрыть собранное»).",
        "Рецепт можно исключить из расчётов кнопкой «⦸ Исключить из расчётов»: он останется",
        "в списке рецептов, но не будет влиять на прогресс, сводку и инвентарь.",
        "Удалить рецепт можно крестиком в списке или кнопкой «Удалить» в карточке — без подтверждения.",
        "Все удалённые за сегодня рецепты сохраняются в разделе «Удалённые за сегодня» до конца дня:",
        "оттуда их можно вернуть. Если добавляемый рецепт совпадает по номеру и названию с уже",
        "существующим, он обновляется; если совпадает только номер, создаётся новый рецепт.",
        "Клик по имени ингредиента в карточке рецепта открывает данные из атласа:",
        "занятие, места добычи, шанс, «До, шт.», запас.",
        "В строке сводки клик по имени раскрывает карточку и показывает рецепты,",
        "где ресурс нужен; кнопка 📋 рядом с кнопкой раскрытия копирует",
        "название ресурса и его локации.",
        "Экспорт сохраняет часы, минуты и секунды в имени файла.",
        "При импорте можно включить «Перезаписать список при импорте», чтобы заменить текущий список импортируемыми рецептами.",
        "Данные хранятся в браузере; для резервной копии есть экспорт в JSON.",
        "",
        "## Пересборка",
        "",
        "```bash",
        "pip install pymupdf",
        "python tools/build_docs.py",
        "```",
        "",
        "Скрипт заново читает PDF, обновляет `docs/`, `public/data/site-data.js` и копию PDF в `public/files/`.",
        "Страницы, стили и скрипты в `public/` скрипт не трогает — их правят вручную.",
        "",
    ]
    (ROOT / "README.md").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser(description="Сборка справочника из PDF")
    ap.add_argument("--pdf", type=Path, default=DEFAULT_PDF)
    args = ap.parse_args()

    if not args.pdf.exists():
        raise SystemExit(f"Не найден PDF: {args.pdf}")

    doc = pymupdf.open(args.pdf)
    pages = extract_pages(doc)
    pages = merge_tight_blocks(pages)
    flow = merge_flow(pages)
    chapters, intro_sections = build_chapters(flow)

    # Убираем из вступления атласа строку-перечисление его же разделов.
    atlas = next((c for c in chapters if not c.num and c.title.lower().startswith("атлас")), None)
    if atlas:
        section_titles = {s.title for s in atlas.sections if s.title}
        for sec in atlas.sections:
            if not sec.title:
                sec.blocks = [b for b in sec.blocks if not is_atlas_index_block(b, section_titles)]

    # Маркер формул: «Формула:» в начале абзаца.
    for ch in chapters:
        for sec in ch.sections:
            for block in sec.blocks:
                if block.kind == "p" and block.runs:
                    first = runs_text(block.runs)
                    if first.startswith("Формула:"):
                        block.kind = "formula"
                        rest = first[len("Формула:") :].lstrip(" :")
                        block.runs = [Run(rest, "plain")]

    write_docs(chapters, intro_sections)
    write_root_readme(chapters)

    SITE_DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    site_data = render_site_data(chapters, intro_sections)
    SITE_DATA_FILE.write_text(site_data, encoding="utf-8")

    PDF_FILE.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(args.pdf, PDF_FILE)

    n_ch = sum(1 for c in chapters if c.num)
    print(f"Готово: {n_ch} глав, {len(chapters) - n_ch} приложение(й)")
    print(f"  docs/ — {n_ch} файлов + README")
    print(f"  {SITE_DATA_FILE.relative_to(ROOT)} — {len(site_data.encode('utf-8')) // 1024} КБ")
    print(f"  {PDF_FILE.relative_to(ROOT)} — копия исходного PDF")


if __name__ == "__main__":
    main()
