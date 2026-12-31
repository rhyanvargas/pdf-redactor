import tempfile
import unittest
from pathlib import Path

import pymupdf

import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "cli"))
import redact_pdf


def write_pdf(path: Path, text: str) -> None:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((50, 700), text)
    doc.save(path)
    doc.close()


class CliRedactionTests(unittest.TestCase):
    def test_custom_term_is_case_insensitive_and_output_name_is_neutral(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "Jane Doe Policy 999.pdf"
            output = Path(tmp) / "redacted-1.pdf"
            write_pdf(source, "Insured: JANE TESTER")
            counts = redact_pdf.redact_pdf(source, output, ["Jane Tester"])
            self.assertGreater(sum(counts.values()), 0)
            text = pymupdf.open(output)[0].get_text()
            self.assertNotIn("JANE TESTER", text)
            self.assertEqual(redact_pdf.default_output_name(1), "redacted-1.pdf")

    def test_form_field_value_is_removed(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "form.pdf"
            output = Path(tmp) / "form-out.pdf"
            doc = pymupdf.open()
            page = doc.new_page()
            widget = pymupdf.Widget()
            widget.field_name = "ssn"
            widget.field_type = pymupdf.PDF_WIDGET_TYPE_TEXT
            widget.rect = pymupdf.Rect(50, 500, 300, 520)
            widget.field_value = "123-45-6789"
            page.add_widget(widget)
            doc.save(source)
            doc.close()
            redact_pdf.redact_pdf(source, output, ["123-45-6789"])
            saved = pymupdf.open(output)
            self.assertNotIn("123-45-6789", saved.tobytes().decode("latin1", "ignore"))
            self.assertEqual(list(saved[0].widgets() or []), [])

    def test_address_rule_removes_street_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "address.pdf"
            output = Path(tmp) / "address-out.pdf"
            write_pdf(source, "Mailing address: 1234 N Oak Ave")
            redact_pdf.redact_pdf(source, output)
            text = pymupdf.open(output)[0].get_text()
            self.assertNotIn("1234 N Oak Ave", text)

    def test_unlabeled_policy_number_is_removed_on_later_pages(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "policy.pdf"
            output = Path(tmp) / "policy-out.pdf"
            doc = pymupdf.open()
            first = doc.new_page()
            first.insert_text((50, 700), "Policy Number: AB12345")
            second = doc.new_page()
            second.insert_text((50, 700), "Reference AB12345")
            doc.save(source)
            doc.close()
            redact_pdf.redact_pdf(source, output)
            saved = pymupdf.open(output)
            self.assertNotIn("AB12345", saved[0].get_text())
            self.assertNotIn("AB12345", saved[1].get_text())

    def test_failed_verification_deletes_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "source.pdf"
            output = Path(tmp) / "redacted-1.pdf"
            write_pdf(source, "Contact canary@example.com")
            original = redact_pdf._verify_bytes

            def fail(_data, _targets, _text):
                raise RuntimeError("Redaction verification failed: targeted text is still present.")

            redact_pdf._verify_bytes = fail
            try:
                with self.assertRaises(RuntimeError):
                    redact_pdf.redact_pdf(source, output)
            finally:
                redact_pdf._verify_bytes = original
            self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
