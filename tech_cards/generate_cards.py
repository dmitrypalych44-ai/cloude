#!/usr/bin/env python3
"""Generate 16 by 14 cm tile information cards from a semicolon CSV export.

The source export contains product names, dimensions and package area in most
rows.  The generator deliberately leaves characteristics that are not present
in the export as ``Н/Д`` instead of guessing them.

The script uses ImageMagick's ``convert`` command only for text rasterisation.
The multi-page PDF is assembled with the Python standard library so the output
pages remain exactly 16 by 14 cm.
"""

import argparse
import csv
import io
import math
import re
import shutil
import subprocess
import tempfile
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path


CARD_WIDTH_PX = 608
CARD_HEIGHT_PX = 532
CARD_WIDTH_MM = 160
CARD_HEIGHT_MM = 140
CARD_WIDTH_PT = CARD_WIDTH_MM / 25.4 * 72
CARD_HEIGHT_PT = CARD_HEIGHT_MM / 25.4 * 72
TABLE_LEFT_X = 3
TABLE_RIGHT_X = 607
TABLE_DIVIDER_X = 280
TABLE_TOP_Y = 303
TABLE_MIDDLE_Y = 417
TABLE_BOTTOM_Y = 532
HEADER_TITLE_X = 25
HEADER_ARTICLE_RIGHT = 583
HEADER_GAP = 14
NAVY = "#00263a"
FONT_BOLD = "DejaVu-Sans-Bold"
THICKNESS_OVERRIDES = {
    "89379138": "8 ММ",
    "89386037": "8 ММ",
    "89420450": "8 ММ",
    "89420454": "8 ММ",
    "89420461": "8 ММ",
}

SIZE_RE = re.compile(
    r"(?P<first>\d+(?:[.,]\d+)?)\s*[xх×]\s*"
    r"(?P<second>\d+(?:[.,]\d+)?)(?:\s*[xх×]\s*(?P<third>\d+(?:[.,]\d+)?))?",
    re.IGNORECASE,
)
AREA_RE = re.compile(r"(?P<area>\d+(?:[.,]\d+)?)\s*м(?:2|²|3)?\b", re.IGNORECASE)
FINAL_AREA_RE = re.compile(r"(?P<area>\d+[.,]\d+)\s*$")
THICKNESS_RE = re.compile(r"(?P<thickness>\d+(?:[.,]\d+)?)\s*мм\b", re.IGNORECASE)
LEADING_KIND_RE = re.compile(
    r"^(?:керамогранит|керамогр|кг|кт|плитка\s+керамическая)\s*",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Card:
    article: str
    source_name: str
    title: str
    dimensions: str
    package_area: str
    pieces: str
    thickness: str
    country: str
    notes: str


def number(value: str) -> float:
    return float(value.replace(",", "."))


def comma_number(value: float, decimals: int = 2) -> str:
    if math.isclose(value, round(value)):
        return str(int(round(value)))
    rendered = f"{value:.{decimals}f}".rstrip("0").rstrip(".")
    return rendered.replace(".", ",")


def parse_dimensions(name: str) -> tuple[float, float] | None:
    match = SIZE_RE.search(name)
    if match is None:
        return None
    first = number(match.group("first"))
    second = number(match.group("second"))
    # Some source rows use millimetres without a decimal point, e.g. 600x600.
    if first > 200:
        first /= 10
    if second > 200:
        second /= 10
    return first, second


def parse_area(name: str) -> float | None:
    match = AREA_RE.search(name)
    if match is not None:
        return number(match.group("area"))
    # A few source rows omit the m2 suffix but end with a decimal area.
    match = FINAL_AREA_RE.search(name)
    return number(match.group("area")) if match is not None else None


def parse_thickness(name: str) -> str:
    match = THICKNESS_RE.search(name)
    if match is None:
        return "Н/Д"
    return f"{comma_number(number(match.group('thickness')))} ММ"


def display_thickness(raw_thickness: str) -> str | None:
    thickness = raw_thickness.strip()
    if not thickness:
        return None
    if thickness.casefold() == "нет на сайте":
        return "НЕТ НА САЙТЕ"
    try:
        return f"{comma_number(number(thickness))} ММ"
    except ValueError:
        return thickness.upper()


def display_country(raw_country: str) -> str:
    country = raw_country.strip()
    if not country:
        return "Н/Д"
    if country.casefold() == "нет на сайте лемана про":
        return "НЕТ НА САЙТЕ"
    return country.upper()


TECHNICAL_TITLE_WORDS_RE = re.compile(
    r"\b(?:"
    r"полированный|полированная|полированное|полир|полирка|пол|"
    r"матовый|матовая|матовое|мат|"
    r"глянцевый|глянцевая|глянцевое|глянцев|глянец|"
    r"лаппато|лапп|карвинг|карв|структурный|структ|рельеф|"
    r"шугар|сатин|сат|шайн|непол|рект|гран|уп|упаковка|"
    r"рп|рм|рm|rm|рл|ркар|ркр|рлс|р|п|м|с|л|c|p|l|s|m|mr|кар|кр|лаппат|лап|gt"
    r")\b\.?",
    re.IGNORECASE,
)


def clean_title(name: str) -> str:
    title = LEADING_KIND_RE.sub("", name.strip())
    title = re.sub(
        r"\d+(?:[.,]\d+)?\s*[xх×]\s*\d+(?:[.,]\d+)?"
        r"(?:\s*[xх×]\s*\d+(?:[.,]\d+)?)?(?:\s*мм)?",
        " ",
        title,
        flags=re.IGNORECASE,
    )
    title = THICKNESS_RE.sub(" ", title)
    title = AREA_RE.sub(" ", title)
    title = FINAL_AREA_RE.sub(" ", title)
    # Remove internal product/colour codes and standalone numbers: the article
    # is already shown separately in the right side of the header.
    # Keep alphanumeric model names such as PO101 and UN05; remove only
    # standalone numeric codes because the article is shown separately.
    title = re.sub(r"\(\s*\)", " ", title)
    title = re.sub(r"\b\d+[A-Za-zА-ЯЁа-яё]+\b", " ", title)
    title = re.sub(r"S\d+", " ", title, flags=re.IGNORECASE)
    title = re.sub(r"\b\d+\b", " ", title)
    title = re.sub(r"\bBRONX\b.*", "BRONX", title, flags=re.IGNORECASE)
    title = re.sub(r"[_/]+", " ", title)
    title = re.sub(r"\b[A-Za-zА-ЯЁа-яё]\.", " ", title)
    title = re.sub(r"(?<=[a-zа-яё])C(?=\s|$)", " ", title)
    title = TECHNICAL_TITLE_WORDS_RE.sub(" ", title)
    title = re.sub(r"\s+", " ", title).strip(" .,;:()-")
    words = title.split()
    if len(words) > 1:
        words = [
            word
            for word in words
            if not re.fullmatch(r"[A-Za-zА-ЯЁа-яё]{1,8}\d{1,5}", word)
        ]
        title = " ".join(words)
    if title.isupper():
        title = title.title()
    return title or "Плитка"


def package_data(
    dimensions: tuple[float, float] | None, area: float | None
) -> tuple[str, str, str]:
    if area is None:
        return "Н/Д", "Н/Д", "Площадь упаковки отсутствует в выгрузке"
    area_text = f"{comma_number(area)} М²"
    if dimensions is None:
        return "Н/Д", area_text, "Размер и количество плиток отсутствуют в выгрузке"
    tile_area = dimensions[0] * dimensions[1] / 10_000
    count = round(area / tile_area) if tile_area else 0
    if count <= 0 or abs(area / tile_area - count) > 0.08:
        return "Н/Д", area_text, "Количество рассчитано неуверенно; требуется проверка"
    return f"{count} ШТ", area_text, ""


def make_card(row: dict[str, str]) -> Card:
    article = row["Артикул"].strip()
    source_name = row["Наименование"].strip()
    dimensions = parse_dimensions(source_name)
    area = parse_area(source_name)
    pieces, area_text, package_note = package_data(dimensions, area)

    if dimensions is None:
        dimensions_text = "Н/Д"
    else:
        # Keep the long side first, matching the supplied example.
        first, second = sorted(dimensions, reverse=True)
        dimensions_text = f"{comma_number(first)}×{comma_number(second)} СМ"

    notes: list[str] = []
    if package_note:
        notes.append(package_note)
    thickness = THICKNESS_OVERRIDES.get(article)
    if thickness is None:
        thickness = display_thickness(row.get("Толщина, мм", ""))
    if thickness is None:
        thickness = parse_thickness(source_name)
    if article == "89457616" and thickness == "Н/Д":
        # The supplied reference card explicitly shows 8 mm for this article.
        thickness = "8 ММ"
    country = display_country(row.get("Страна производства", ""))
    if thickness == "Н/Д":
        notes.append("Толщина отсутствует в выгрузке")
    elif thickness == "НЕТ НА САЙТЕ":
        notes.append("Толщина отсутствует на сайте")
    if country == "Н/Д":
        notes.append("Страна-производитель отсутствует в выгрузке")
    return Card(
        article=article,
        source_name=source_name,
        title=clean_title(source_name),
        dimensions=dimensions_text,
        package_area=area_text,
        pieces=pieces,
        thickness=thickness,
        country=country,
        notes="; ".join(notes),
    )


def text_width(text: str, font_size: float) -> float:
    # A conservative estimate works for the fixed DejaVu Sans bold font and
    # avoids adding a font-measurement dependency to the generator.
    return len(text) * font_size * 0.75


def fitting_font_size(
    text: str,
    maximum: float,
    available: float,
    width_factor: float = 0.75,
    minimum: float = 18.0,
) -> float:
    if not text:
        return maximum
    estimated_width = len(text) * width_factor
    return max(minimum, min(maximum, available / max(estimated_width, 1)))


def title_width_factor(title: str) -> float:
    """Estimate the bold font width, accounting for wider Cyrillic glyphs."""
    if not title:
        return 0.65
    cyrillic = sum("А" <= character.upper() <= "Я" for character in title)
    ratio = cyrillic / len(title)
    return 0.65 + ratio * 0.18


def csv_rows(source: Path) -> list[Card]:
    with source.open("r", encoding="utf-8-sig", newline="") as handle:
        return [make_card(row) for row in csv.DictReader(handle, delimiter=";")]


def write_manifest(cards: list[Card], destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, delimiter=";", lineterminator="\n")
        writer.writerow(
            [
                "Артикул",
                "Наименование из выгрузки",
                "Название на фишке",
                "Размер плитки",
                "Штук в упаковке",
                "Площадь упаковки",
                "Толщина",
                "Страна-производитель",
                "Примечание",
            ]
        )
        for card in cards:
            writer.writerow(
                [
                    card.article,
                    card.source_name,
                    card.title,
                    card.dimensions,
                    card.pieces,
                    card.package_area,
                    card.thickness,
                    card.country,
                    card.notes,
                ]
            )


def draw_text(text: str, x: float, y: float) -> str:
    escaped = text.replace("\\", "\\\\").replace('"', '\\"')
    return f'text {x:.1f},{y:.1f} "{escaped}"'


def render_card(card: Card, png_path: Path) -> None:
    article_text = f"арт. {card.article}"
    article_size = 28
    article_x = HEADER_ARTICLE_RIGHT - len(article_text) * article_size * 0.65
    title_available = article_x - HEADER_TITLE_X - HEADER_GAP
    title_size = fitting_font_size(
        card.title,
        30,
        title_available,
        title_width_factor(card.title),
        minimum=12,
    )
    dimensions_size = fitting_font_size(card.dimensions, 64, 274, 0.72)
    package = (
        f"{card.pieces.replace(' ШТ', 'шт')} ={card.package_area.replace(',', '.')}"
        if card.pieces != "Н/Д" and card.package_area != "Н/Д"
        else card.package_area
    )
    package_size = fitting_font_size(package, 55, 274, 0.68)
    thickness_size = fitting_font_size(card.thickness, 62, 274, 0.72)
    country_size = fitting_font_size(card.country, 55, 274, 0.72)
    left_center_x = (TABLE_LEFT_X + TABLE_DIVIDER_X) / 2
    right_center_x = (TABLE_DIVIDER_X + TABLE_RIGHT_X) / 2
    command = [
        "convert",
        "-size",
        f"{CARD_WIDTH_PX}x{CARD_HEIGHT_PX}",
        "xc:white",
        "-font",
        FONT_BOLD,
        "-fill",
        NAVY,
        "-draw",
        "rectangle 0,0 607,77",
        "-fill",
        "white",
        "-pointsize",
        str(round(title_size)),
        "-draw",
        draw_text(card.title, HEADER_TITLE_X, 54),
        "-pointsize",
        str(round(article_size)),
        "-draw",
        draw_text(article_text, article_x, 54),
        "-fill",
        "black",
        "-pointsize",
        str(round(dimensions_size)),
        "-draw",
        draw_text(
            card.dimensions,
            left_center_x - len(card.dimensions) * dimensions_size * 0.70 / 2,
            374,
        ),
        "-pointsize",
        str(round(package_size)),
        "-draw",
        draw_text(package, right_center_x - text_width(package, package_size) / 2, 374),
        "-pointsize",
        "21",
        "-draw",
        draw_text("РАЗМЕР ПЛИТКИ", left_center_x - text_width("РАЗМЕР ПЛИТКИ", 21) / 2, 407),
        "-pointsize",
        "20",
        "-draw",
        draw_text(
            "КОЛИЧЕСТВО В УПАКОВКЕ",
            right_center_x - text_width("КОЛИЧЕСТВО В УПАКОВКЕ", 20) / 2,
            407,
        ),
        "-pointsize",
        str(round(thickness_size)),
        "-draw",
        draw_text(card.thickness, left_center_x - text_width(card.thickness, thickness_size) / 2, 486),
        "-pointsize",
        str(round(country_size)),
        "-draw",
        draw_text(card.country, right_center_x - text_width(card.country, country_size) / 2, 486),
        "-pointsize",
        "20",
        "-draw",
        draw_text("ТОЛЩИНА ПЛИТКИ", left_center_x - text_width("ТОЛЩИНА ПЛИТКИ", 20) / 2, 520),
        "-pointsize",
        "18",
        "-draw",
        draw_text(
            "СТРАНА-ПРОИЗВОДИТЕЛЬ",
            right_center_x - text_width("СТРАНА-ПРОИЗВОДИТЕЛЬ", 18) / 2,
            520,
        ),
        "-fill",
        "none",
        "-stroke",
        "#808080",
        "-strokewidth",
        "1",
        "-draw",
        f"rectangle {TABLE_LEFT_X},{TABLE_TOP_Y} {TABLE_RIGHT_X},{TABLE_BOTTOM_Y}",
        "-draw",
        f"line {TABLE_DIVIDER_X},{TABLE_TOP_Y} {TABLE_DIVIDER_X},{TABLE_BOTTOM_Y}",
        "-draw",
        f"line {TABLE_LEFT_X},{TABLE_MIDDLE_Y} {TABLE_RIGHT_X},{TABLE_MIDDLE_Y}",
        "PNG24:" + str(png_path),
    ]
    subprocess.run(command, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def png_rgb_data(path: Path) -> tuple[int, int, bytes]:
    """Read an 8-bit RGB/RGBA PNG without adding a Python image dependency."""
    raw = path.read_bytes()
    if raw[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"Not a PNG file: {path}")
    position = 8
    width = height = bit_depth = color_type = None
    chunks: list[bytes] = []
    while position < len(raw):
        length = int.from_bytes(raw[position : position + 4], "big")
        kind = raw[position + 4 : position + 8]
        content = raw[position + 8 : position + 8 + length]
        position += 12 + length
        if kind == b"IHDR":
            width = int.from_bytes(content[0:4], "big")
            height = int.from_bytes(content[4:8], "big")
            bit_depth = content[8]
            color_type = content[9]
        elif kind == b"IDAT":
            chunks.append(content)
        elif kind == b"IEND":
            break
    if (width, height, bit_depth, color_type) != (
        CARD_WIDTH_PX,
        CARD_HEIGHT_PX,
        8,
        2,
    ):
        raise ValueError(f"Expected an 8-bit RGB card PNG, got {path}")

    compressed = zlib.decompress(b"".join(chunks))
    row_size = width * 3
    rows: list[bytes] = []
    offset = 0
    previous = bytes(row_size)
    for _ in range(height):
        filter_type = compressed[offset]
        current = bytearray(compressed[offset + 1 : offset + 1 + row_size])
        offset += row_size + 1
        for index in range(row_size):
            left = current[index - 3] if index >= 3 else 0
            up = previous[index]
            up_left = previous[index - 3] if index >= 3 else 0
            if filter_type == 1:
                current[index] = (current[index] + left) & 255
            elif filter_type == 2:
                current[index] = (current[index] + up) & 255
            elif filter_type == 3:
                current[index] = (current[index] + ((left + up) // 2)) & 255
            elif filter_type == 4:
                predictor = left + up - up_left
                distances = (abs(predictor - left), abs(predictor - up), abs(predictor - up_left))
                nearest = (left, up, up_left)[distances.index(min(distances))]
                current[index] = (current[index] + nearest) & 255
            elif filter_type != 0:
                raise ValueError(f"Unsupported PNG filter {filter_type}")
        row = bytes(current)
        rows.append(row)
        previous = row
    return width, height, b"".join(rows)


def pdf_bytes(png_paths: list[Path]) -> bytes:
    objects: list[bytes] = [b"<< /Type /Catalog /Pages 2 0 R >>", b""]
    page_numbers = []
    for png_path in png_paths:
        page_object_number = len(objects) + 1
        content_object_number = page_object_number + 1
        image_object_number = page_object_number + 2
        page_numbers.append(page_object_number)
        content = (
            f"q {CARD_WIDTH_PT:.4f} 0 0 {CARD_HEIGHT_PT:.4f} 0 0 cm /Im1 Do Q"
        ).encode("ascii")
        width, height, pixels = png_rgb_data(png_path)
        image_stream = zlib.compress(pixels, level=9)
        objects.extend(
            [
                (
                    f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {CARD_WIDTH_PT:.4f} {CARD_HEIGHT_PT:.4f}] "
                    f"/Resources << /XObject << /Im1 {image_object_number} 0 R >> >> "
                    f"/Contents {content_object_number} 0 R >>"
                ).encode("ascii"),
                f"<< /Length {len(content)} >>\nstream\n".encode("ascii")
                + content
                + b"\nendstream",
                (
                    f"<< /Type /XObject /Subtype /Image /Width {width} /Height {height} "
                    f"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode "
                    f"/Length {len(image_stream)} >>\nstream\n"
                ).encode("ascii")
                + image_stream
                + b"\nendstream",
            ]
        )
    kids = " ".join(f"{number} 0 R" for number in page_numbers)
    objects[1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_numbers)} >>".encode("ascii")

    output = io.BytesIO(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    output.seek(0, io.SEEK_END)
    offsets = [0]
    for number, obj in enumerate(objects, start=1):
        offsets.append(output.tell())
        output.write(f"{number} 0 obj\n".encode("ascii"))
        output.write(obj)
        output.write(b"\nendobj\n")
    xref_offset = output.tell()
    output.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    output.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        output.write(f"{offset:010d} 00000 n \n".encode("ascii"))
    output.write(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_offset}\n%%EOF\n"
        ).encode("ascii")
    )
    return output.getvalue()


def generate(source: Path, output_dir: Path) -> None:
    cards = csv_rows(source)
    output_dir.mkdir(parents=True, exist_ok=True)
    write_manifest(cards, output_dir / "manifest.csv")
    pdf_path = output_dir / "tile_tech_cards_16x14cm.pdf"
    zip_path = output_dir / "tile_tech_cards_png.zip"

    with tempfile.TemporaryDirectory(prefix="tile_cards_") as temporary:
        temporary_dir = Path(temporary)
        png_paths: list[Path] = []
        for card in cards:
            png_path = temporary_dir / f"{card.article}.png"
            render_card(card, png_path)
            png_paths.append(png_path)
        pdf_path.write_bytes(pdf_bytes(png_paths))
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for png_path in png_paths:
                archive.write(png_path, f"cards/{png_path.name}")

    print(f"Generated {len(cards)} cards")
    print(f"PDF: {pdf_path} ({pdf_path.stat().st_size:,} bytes)")
    print(f"PNG archive: {zip_path} ({zip_path.stat().st_size:,} bytes)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="semicolon-delimited CSV export")
    parser.add_argument("output", type=Path, help="directory for the deliverables")
    args = parser.parse_args()
    if shutil.which("convert") is None:
        raise SystemExit("ImageMagick 'convert' is required")
    generate(args.source, args.output)


if __name__ == "__main__":
    main()
