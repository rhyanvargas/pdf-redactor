import * as mupdf from "mupdf";

const stream = (body, dict = "") =>
  `<<${dict} /Length ${body.length}>>\nstream\n${body}\nendstream`;

const FONT =
  "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>";

export function buildPdf({ content, catalog = "", page = "", extra = [], trailer = "" }) {
  const objects = [
    `<</Type/Catalog/Pages 2 0 R ${catalog}>>`,
    "<</Type/Pages/Count 1/Kids[3 0 R]>>",
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R ${page}>>`,
    stream(content),
    FONT,
    ...extra,
  ];

  let pdf = "%PDF-1.7\n";
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R ${trailer}>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

export function textLine(text, y = 700) {
  return `BT /F1 12 Tf 50 ${y} Td (${text}) Tj ET\n`;
}

export function dumpPdf(bytes) {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  let dump = doc.getTrailer().toString(true, true);
  const count = doc.countObjects();
  for (let i = 1; i < count; i++) {
    const object = doc.newIndirect(i);
    dump += `\n${object.resolve().toString(true, true)}`;
    if (object.isStream()) {
      dump += `\n${Buffer.from(object.readStream().asUint8Array()).toString("latin1")}`;
    }
  }
  dump = dump.replace(/<([0-9a-fA-F]{4,})>/g, (match, hex) =>
    hex.length % 2 === 0 ? Buffer.from(hex, "hex").toString("latin1") : match
  );
  const text = doc.loadPage(0).toStructuredText("preserve-whitespace").asText();
  return { dump, text };
}

export function containsNeedle(bytes, needle) {
  const { dump, text } = dumpPdf(bytes);
  return dump.includes(needle) || text.includes(needle);
}

const EMAIL = "canary@example.com";
const base = textLine(`Contact ${EMAIL}`);

export const FIXTURES = [
  {
    name: "page_text",
    pdf: buildPdf({ content: base }),
    needle: EMAIL,
    expectRemoved: true,
  },
  {
    name: "info_author",
    pdf: buildPdf({
      content: base,
      extra: ["<</Author(InfoCanary)>>"],
      trailer: "/Info 6 0 R",
    }),
    needle: "InfoCanary",
    expectRemoved: true,
  },
  {
    name: "info_custom",
    pdf: buildPdf({
      content: base,
      extra: ["<</Company(CustomCanary)>>"],
      trailer: "/Info 6 0 R",
    }),
    needle: "CustomCanary",
    expectRemoved: true,
  },
  {
    name: "case_mismatch",
    pdf: buildPdf({ content: textLine("Insured: JANE TESTER") }),
    customTerms: ["Jane Tester"],
    needle: "JANE TESTER",
    expectRemoved: true,
  },
  {
    name: "form_field",
    pdf: buildPdf({
      content: base,
      catalog: "/AcroForm<</Fields[6 0 R]/DA(/Helv 12 Tf 0 g)>>",
      page: "/Annots[6 0 R]",
      extra: [
        "<</Type/Annot/Subtype/Widget/FT/Tx/T(ssn)/V(123-45-6789)/Rect[50 500 300 520]/F 4/P 3 0 R/DA(/F1 12 Tf 0 g)/AP<</N 7 0 R>>>>",
        stream("BT /F1 12 Tf 2 4 Td (123-45-6789) Tj ET", "/Type/XObject/Subtype/Form/BBox[0 0 250 20]/Resources<</Font<</F1 5 0 R>>>>"),
      ],
    }),
    customTerms: ["123-45-6789"],
    needle: "123-45-6789",
    expectRemoved: true,
  },
  {
    name: "xmp",
    pdf: buildPdf({
      content: base,
      catalog: "/Metadata 6 0 R",
      extra: [stream("<x:xmpmeta xmlns:x='adobe:ns:meta/'>XmpCanary</x:xmpmeta>", "/Type/Metadata/Subtype/XML")],
    }),
    needle: "XmpCanary",
    expectRemoved: true,
  },
  {
    name: "bookmark",
    pdf: buildPdf({
      content: base,
      catalog: "/Outlines 6 0 R",
      extra: [
        "<</Type/Outlines/First 7 0 R/Last 7 0 R/Count 1>>",
        "<</Title(BookmarkCanary)/Parent 6 0 R/Dest[3 0 R/Fit]>>",
      ],
    }),
    needle: "BookmarkCanary",
    expectRemoved: true,
  },
  {
    name: "attachment",
    pdf: buildPdf({
      content: base,
      catalog: "/Names<</EmbeddedFiles<</Names[(a.txt) 6 0 R]>>>>",
      extra: [
        "<</Type/Filespec/F(a.txt)/EF<</F 7 0 R>>>>",
        stream("AttachCanary", "/Type/EmbeddedFile"),
      ],
    }),
    needle: "AttachCanary",
    expectRemoved: true,
  },
  {
    name: "comment",
    pdf: buildPdf({
      content: base,
      page: "/Annots[6 0 R]",
      extra: ["<</Type/Annot/Subtype/Text/Rect[50 100 70 120]/Contents(CommentCanary)>>"],
    }),
    needle: "CommentCanary",
    expectRemoved: true,
  },
  {
    name: "mailto_link",
    pdf: buildPdf({
      content: base,
      page: "/Annots[6 0 R]",
      extra: ["<</Type/Annot/Subtype/Link/Rect[50 100 200 120]/A<</S/URI/URI(mailto:linkcanary@example.com)>>>>"],
    }),
    needle: "linkcanary",
    expectRemoved: true,
  },
  {
    name: "actualtext_partial",
    pdf: buildPdf({
      content:
        "BT /F1 12 Tf 50 700 Td /Span <</ActualText(ID: actcanary@example.com)>> BDC (ID: actcanary@example.com) Tj EMC ET",
    }),
    needle: "actcanary",
    expectRemoved: true,
  },
  {
    name: "actualtext_struct",
    pdf: buildPdf({
      content:
        "/Span <</MCID 0>> BDC BT /F1 12 Tf 50 700 Td (structcanary@example.com) Tj ET EMC",
      catalog: "/MarkInfo<</Marked true>>/StructTreeRoot 6 0 R",
      page: "/StructParents 0",
      extra: [
        "<</Type/StructTreeRoot/K 7 0 R/ParentTree<</Nums[0 [7 0 R]]>>>>",
        "<</Type/StructElem/S/Span/P 6 0 R/Pg 3 0 R/K 0/ActualText(structcanary@example.com)>>",
      ],
    }),
    needle: "structcanary",
    expectRemoved: true,
  },
  {
    name: "dotted_dob",
    pdf: buildPdf({ content: textLine("D.O.B.: 01/02/1980") }),
    needle: "01/02/1980",
    expectRemoved: true,
  },
  {
    name: "keeps_statement_date",
    pdf: buildPdf({
      content: `${textLine("Statement Date: 12/09/2026")}${textLine(`Contact ${EMAIL}`, 680)}`,
    }),
    needle: "12/09/2026",
    expectRemoved: false,
  },
];
