#!/usr/bin/env python3
"""
Minimal-dependency local PDF PII redactor CLI.
Uses only Python stdlib + PyMuPDF (AGPLv3).
Permanently removes matched text from PDF content streams and scrubs metadata.
"""

import argparse
import re
from pathlib import Path
import pymupdf  # PyMuPDF

DATE_VALUE = (
    r"(?:\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})|\d{4}[/-]\d{1,2}[/-]\d{1,2}|"
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|"
    r"Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}|"
    r"\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|"
    r"Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|"
    r"Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{4})"
)

PII_PATTERNS = {
    "EMAIL": r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b",
    "SSN": r"\b\d{3}-\d{2}-\d{4}\b",
    "PHONE": r"(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b",
    "CREDIT_CARD": r"\b(?:\d{4}[-\s]?){3}\d{4}\b",
    "IPV4": r"\b(?:\d{1,3}\.){3}\d{1,3}\b",
    "DOB": (
        r"(?:\b(?:date\s+of\s+birth|birth\s*date|born(?:\s+on)?)|"
        r"\bd\.?\s*o\.?\s*b\.?)\s*[:#-]?\s*(" + DATE_VALUE + ")"
    ),
    "POLICY_NUMBER": (
        r"\b(?:policy|contract|certificate)(?:\s*(?:number|no\.?|num\.?|id|#)|\s*:)"
        r"\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,}[A-Z0-9])\b"
    ),
}

ADDRESS_PATTERNS = [
    (
        r"\b\d{1,6}[ \t]+(?:[NSEW]\.?[ \t]+)?[A-Za-z0-9][A-Za-z0-9.' \t-]{1,40}\b"
        r"(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|"
        r"Lane|Ln\.?|Way|Court|Ct\.?|Circle|Cir\.?|Place|Pl\.?|Terrace|Ter\.?|"
        r"Parkway|Pkwy\.?|Trail|Trl\.?|Highway|Hwy\.?|Loop|Pass|Pike|Alley|Aly\.?|"
        r"Square|Sq\.?)"
        r"(?:[ \t,]+(?:Apt\.?|Apartment|Suite|Ste\.?|Unit|Bldg\.?|Building|Fl\.?|"
        r"Floor|Rm\.?|Room|#)[ \t]*[A-Za-z0-9-]+)?\b"
    ),
    r"\bP\.?[ \t]*O\.?[ \t]*Box[ \t]+\d+[A-Za-z]?\b",
    (
        r"\b[A-Z][A-Za-z.'-]*(?:[ \t]+[A-Z][A-Za-z.'-]*){0,3},?[ \t]+"
        r"(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|"
        r"MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|"
        r"VA|WA|WV|WI|WY|DC)[ \t]+\d{5}(?:-\d{4})?\b"
    ),
]


def default_output_name(index: int) -> str:
    return f"redacted-{index}.pdf"


def _page_text(page) -> str:
    return page.get_text("text")


def _targets_for_page(page_text: str, custom_terms: list[str] | None) -> list[tuple[str, str]]:
    targets: list[tuple[str, str]] = []
    seen: set[str] = set()
    for label, pattern in PII_PATTERNS.items():
        for match in re.finditer(pattern, page_text, flags=re.IGNORECASE):
            value = (match.group(1) if match.lastindex else match.group(0)).strip()
            if not value or value.lower() in seen:
                continue
            if label == "POLICY_NUMBER" and not re.search(r"\d", value):
                continue
            seen.add(value.lower())
            targets.append((label, value))
    for pattern in ADDRESS_PATTERNS:
        for match in re.finditer(pattern, page_text):
            value = match.group(0).strip()
            if not value or value.lower() in seen:
                continue
            seen.add(value.lower())
            targets.append(("ADDRESS", value))
    for term in custom_terms or []:
        term = term.strip()
        if term and term.lower() not in seen:
            seen.add(term.lower())
            targets.append(("CUSTOM", term))
    return targets


def _strip_hidden(doc: pymupdf.Document) -> None:
    doc.set_metadata({})
    try:
        doc.del_xml_metadata()
    except Exception:
        pass
    doc.set_toc([])
    for name in list(doc.embfile_names()):
        doc.embfile_del(name)
    for page in doc:
        for annot in list(page.annots() or []):
            page.delete_annot(annot)
        for link in list(page.get_links()):
            page.delete_link(link)


def _verify(path: Path, targets: list[str]) -> None:
    doc = pymupdf.open(path)
    raw = doc.tobytes(expand=255).decode("latin1", "ignore").lower()
    text = "\n".join(page.get_text() for page in doc).lower()
    doc.close()
    haystack = raw + "\n" + text
    for target in targets:
        needle = target.strip().lower()
        if needle and needle in haystack:
            raise RuntimeError("Redaction verification failed: targeted text is still present.")


def redact_pdf(
    input_path: Path,
    output_path: Path,
    custom_terms: list[str] | None = None,
    fill_color: tuple[float, float, float] = (0, 0, 0),
    show_labels: bool = False,
    rasterize: bool = False,
) -> dict[str, int]:
    """Redacts PII from a single PDF and saves a sanitized copy."""
    doc = pymupdf.open(input_path)
    if doc.needs_pass:
        doc.close()
        raise RuntimeError("Password-protected PDFs are not supported.")
    doc.bake(annots=True, widgets=True)

    counts: dict[str, int] = {k: 0 for k in PII_PATTERNS}
    counts["ADDRESS"] = 0
    if custom_terms:
        counts["CUSTOM"] = 0

    verify_targets: list[str] = [term.strip() for term in custom_terms or [] if term.strip()]

    for page in doc:
        page_text = _page_text(page)
        for label, match in _targets_for_page(page_text, custom_terms):
            verify_targets.append(match)
            for rect in page.search_for(match):
                annot_text = f"[{label}]" if show_labels else ""
                page.add_redact_annot(
                    rect,
                    text=annot_text,
                    fill=fill_color,
                    text_color=(1, 1, 1),
                )
                counts[label] = counts.get(label, 0) + 1
        page.apply_redactions(
            images=pymupdf.PDF_REDACT_IMAGE_PIXELS,
            graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
            text=pymupdf.PDF_REDACT_TEXT_REMOVE,
        )

    _strip_hidden(doc)

    if rasterize:
        raster = pymupdf.open()
        for page in doc:
            pix = page.get_pixmap(matrix=pymupdf.Matrix(2, 2), alpha=False)
            new_page = raster.new_page(width=page.rect.width, height=page.rect.height)
            new_page.insert_image(new_page.rect, pixmap=pix)
        doc.close()
        raster.save(output_path, garbage=4, deflate=True, clean=True)
        raster.close()
    else:
        doc.save(output_path, garbage=4, deflate=True, clean=True)
        doc.close()

    try:
        _verify(output_path, verify_targets)
    except Exception:
        output_path.unlink(missing_ok=True)
        raise
    return counts


def main():
    parser = argparse.ArgumentParser(
        description="Permanently redact PII from PDFs locally."
    )
    parser.add_argument("input", type=Path, help="Input PDF file or folder")
    parser.add_argument(
        "-o", "--output", type=Path, help="Output PDF file or folder"
    )
    parser.add_argument(
        "-t",
        "--terms",
        nargs="*",
        help="Extra literal words/names to redact (e.g. -t 'John Doe' '123 Main St')",
    )
    parser.add_argument(
        "--labels",
        action="store_true",
        help="Print [EMAIL], [SSN], etc. inside the black redaction boxes",
    )
    parser.add_argument(
        "--rasterize",
        action="store_true",
        help="Rebuild each page as an image after redaction",
    )
    args = parser.parse_args()

    if args.input.is_file():
        out = args.output or args.input.with_name(default_output_name(1))
        counts = redact_pdf(
            args.input, out, args.terms, show_labels=args.labels, rasterize=args.rasterize
        )
        print(f"Saved: {out} | Redacted: {sum(counts.values())} items {counts}")
    elif args.input.is_dir():
        out_dir = args.output or args.input / "redacted"
        out_dir.mkdir(parents=True, exist_ok=True)
        for index, pdf_file in enumerate(sorted(args.input.glob("*.pdf")), start=1):
            out_file = out_dir / default_output_name(index)
            counts = redact_pdf(
                pdf_file, out_file, args.terms, show_labels=args.labels, rasterize=args.rasterize
            )
            print(f"Saved: {out_file.name} | Redacted: {sum(counts.values())} items")
    else:
        raise FileNotFoundError(f"Input not found: {args.input}")


if __name__ == "__main__":
    main()
