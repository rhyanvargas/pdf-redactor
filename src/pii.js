const DATE_VALUE =
  "(?:\\d{1,2}[/-]\\d{1,2}[/-](?:\\d{4}|\\d{2})|\\d{4}[/-]\\d{1,2}[/-]\\d{1,2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{4})";

const US_STATES =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";

export const DEFAULT_PATTERNS = [
  "EMAIL",
  "SSN",
  "PHONE",
  "CREDIT_CARD",
  "IPV4",
  "DOB",
  "ADDRESS",
  "POLICY_NUMBER",
];

export const PII_PATTERNS = {
  EMAIL: [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  SSN: [/\b\d{3}-\d{2}-\d{4}\b/g],
  PHONE: [/(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g],
  CREDIT_CARD: [/\b(?:\d{4}[-\s]?){3}\d{4}\b/g],
  IPV4: [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g],
  DOB: [
    new RegExp(
      `(?:\\b(?:date\\s+of\\s+birth|birth\\s*date|born(?:\\s+on)?)|\\bd\\.?\\s*o\\.?\\s*b\\.?)\\s*[:#-]?\\s*(${DATE_VALUE})`,
      "gi"
    ),
  ],
  POLICY_NUMBER: [
    /\b(?:policy|contract|certificate)(?:\s*(?:number|no\.?|num\.?|id|#)|\s*:)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,}[A-Z0-9])\b/gi,
  ],
  ADDRESS: [
    /\b\d{1,6}[ \t]+(?:[NSEW]\.?[ \t]+)?[A-Za-z0-9][A-Za-z0-9.' \t-]{1,40}\b(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Way|Court|Ct\.?|Circle|Cir\.?|Place|Pl\.?|Terrace|Ter\.?|Parkway|Pkwy\.?|Trail|Trl\.?|Highway|Hwy\.?|Loop|Pass|Pike|Alley|Aly\.?|Square|Sq\.?)(?:[ \t,]+(?:Apt\.?|Apartment|Suite|Ste\.?|Unit|Bldg\.?|Building|Fl\.?|Floor|Rm\.?|Room|#)[ \t]*[A-Za-z0-9-]+)?\b/gi,
    /\bP\.?[ \t]*O\.?[ \t]*Box[ \t]+\d+[A-Za-z]?\b/gi,
    new RegExp(
      `\\b[A-Z][A-Za-z.'-]*(?:[ \\t]+[A-Z][A-Za-z.'-]*){0,3},?[ \\t]+(?:${US_STATES})[ \\t]+\\d{5}(?:-\\d{4})?\\b`,
      "g"
    ),
  ],
};

export const DOC_WIDE_LABELS = new Set(["DOB", "POLICY_NUMBER"]);

export function extractMatches(label, pageText) {
  const regexes = PII_PATTERNS[label];
  if (!regexes) return [];
  const results = new Set();

  for (const regex of regexes) {
    regex.lastIndex = 0;
    for (const match of pageText.matchAll(regex)) {
      const value = (match[1] ?? match[0]).replace(/\s+/g, " ").trim();
      if (!value) continue;
      if (label === "POLICY_NUMBER" && !/\d/.test(value)) continue;
      results.add(value);
    }
  }
  return Array.from(results);
}
