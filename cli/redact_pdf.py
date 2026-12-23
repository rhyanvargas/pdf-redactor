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

PII_PATTERNS = {
    "EMAIL": r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b",
    "SSN": r"\b\d{3}-\d{2}-\d{4}\b",
    "PHONE": r"(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b",
    "CREDIT_CARD": r"\b(?:\d{4}[-\s]?){3}\d{4}\b",
    "IPV4": r"\b(?:\d{1,3}\.){3}\d{1,3}\b",
}


def redact_pdf(
    input_path: Path,
    output_path: Path,
    custom_terms: list[str] | None = None,
    fill_color: tuple[float, float, float] = (0, 0, 0),
    show_labels: bool = False,
) -> dict[str, int]:
    """Redacts PII from a single PDF and saves a sanitized copy."""
    doc = pymupdf.open(input_path)
    counts: dict[str, int] = {k: 0 for k in PII_PATTERNS}
    if custom_terms:
        counts["CUSTOM"] = 0

    for page in doc:
        page_text = page.get_text("text")

        for label, pattern in PII_PATTERNS.items():
            matches = set(re.findall(pattern, page_text))
            for match in matches:
                for rect in page.search_for(match):
                    annot_text = f"[{label}]" if show_labels else ""
                    page.add_redact_annot(
                        rect,
                        text=annot_text,
                        fill=fill_color,
                        text_color=(1, 1, 1),
                    )
                    counts[label] += 1

        if custom_terms:
            for term in custom_terms:
                term = term.strip()
                if not term:
                    continue
                for rect in page.search_for(term):
                    annot_text = "[REDACTED]" if show_labels else ""
                    page.add_redact_annot(
                        rect,
                        text=annot_text,
                        fill=fill_color,
                        text_color=(1, 1, 1),
                    )
                    counts["CUSTOM"] += 1

        page.apply_redactions(
            images=pymupdf.PDF_REDACT_IMAGE_PIXELS,
            graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
            text=pymupdf.PDF_REDACT_TEXT_REMOVE,
        )

    doc.set_metadata({})
    doc.save(output_path, garbage=4, deflate=True, clean=True)
    doc.close()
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
    args = parser.parse_args()

    if args.input.is_file():
        out = args.output or args.input.with_name(f"{args.input.stem}_redacted.pdf")
        counts = redact_pdf(args.input, out, args.terms, show_labels=args.labels)
        print(f"Saved: {out} | Redacted: {sum(counts.values())} items {counts}")
    elif args.input.is_dir():
        out_dir = args.output or args.input / "redacted"
        out_dir.mkdir(parents=True, exist_ok=True)
        for pdf_file in sorted(args.input.glob("*.pdf")):
            out_file = out_dir / pdf_file.name
            counts = redact_pdf(pdf_file, out_file, args.terms, show_labels=args.labels)
            print(f"Saved: {out_file.name} | Redacted: {sum(counts.values())} items")
    else:
        raise FileNotFoundError(f"Input not found: {args.input}")


if __name__ == "__main__":
    main()
