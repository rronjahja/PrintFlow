# PrintFlow E-Invoice · ZUGFeRD 2.3 / Factur-X on PDF/A-3b

Validation evidence and deployment notes. Sample artifacts produced by the
actual pipeline are in `docs/samples/`.

## Issuing

`POST /api/v1/templates/{id}/generate` on a template with `layout.einvoice.enabled = true` returns:

- a **PDF/A-3b** document (embedded fonts, sRGB OutputIntent, PDF/A XMP identification)
- **`factur-x.xml`** (UN/CEFACT CII, EN 16931) embedded with `AFRelationship /Alternative`,
  the document-level `/AF` array and the Factur-X XMP extension schema
- the XML separately in `einvoice.xmlBase64` plus the preflight report in `einvoice.preflight`

`POST /api/v1/templates/{id}/einvoice.xml` returns the bare XML (raw `application/xml`,
or a JSON envelope with `?format=json`). Same key and quota semantics as generate.

Profiles: `MINIMUM`, `BASIC`, `EN16931` (default), `XRECHNUNG`.

Capability matrix, each case validated with the official KoSIT tool:

| Fixture | Covers | KoSIT |
|---|---|---|
| 01 standard, mixed 19%/7% | multi-rate breakdown | ACCEPTABLE |
| 02 credit note | type code 381, friendly value CREDIT | ACCEPTABLE |
| 03 reverse charge | category AE, exemption reason VATEX-EU-AE, buyer VAT check | ACCEPTABLE |
| 04 intra-community | category K, ship-to country BT-80, delivery date BR-IC-11 | ACCEPTABLE |
| 05 export | category G, VATEX-EU-G | ACCEPTABLE |
| 06 exempt | category E with custom exemption reason | ACCEPTABLE |
| 07 discount + shipping | BG-20/21, per-rate basis per BR-45, BR-CO-11/12/13 | ACCEPTABLE |
| 08 prepaid + rounding | BT-113/BT-114 in the amount due, BR-CO-16 | ACCEPTABLE |

Reproduce: `node test-einvoice-matrix.js` writes the XML files, then run the KoSIT
validation tool with the XRechnung configuration against `/tmp/fixtures/*.xml`.

**Compliance guarantee:** a non-preview generate that violates EN 16931 fails with
`EINVOICE_PREFLIGHT_FAILED` and the exact rule list. Totals and per-rate VAT amounts
(including allowances and charges) are computed from the lines, so BR-CO-10..16 and
BR-45 hold by construction.

## Validator results (full PDF path)

veraPDF via Mustang 2.20.0, on PDFs generated through the API:
```
ValidationResult [flavour=3b, totalAssertions=4740..5423, assertions=[], isCompliant=true]
```
EN 16931 schematron: 162 rules fired, 0 failed. Credit note PDF (381): same result.

KoSIT validation tool 1.5.0 + XRechnung 3.0.2 configuration (2025-07-10):
`Schema Y · Schematron Y · ACCEPTABLE` for all fixtures, the EN16931 profile and the
XRECHNUNG profile.

## Receiving

`POST /api/v1/einvoice/parse` accepts a ZUGFeRD/Factur-X **PDF** or bare **XML**
(CII or UBL, so XRechnung files in either syntax work). Body: raw file
(`Content-Type: application/pdf` or `application/xml`) or JSON `{ contentBase64, fileName }`.

Response: source info (embedded attachment name), detected syntax and profile, the full
structured invoice (parties, dates, lines, allowances/charges, tax breakdown, declared
totals) and an audit of the declared values against the EN 16931 calculation rules
(BR-CO-10, 13, 14, 15, 16, 17 plus presence rules and exemption reasons).

Distinct error codes: `NO_EMBEDDED_XML` (a plain PDF, the key message for the mandate),
`INVALID_PDF`, `INVALID_XML`, `UNSUPPORTED_XML`. Stateless, nothing is stored, rate
limited per client IP (default 60/hour, `EINVOICE_PARSE_RATE_MAX`).

Test suite: `node test-einvoice-parse.js` (29 checks: PDF round trip, CII, UBL,
reverse charge exemption pickup, plain PDF rejection, garbage rejection, tampered
totals flagged as BR-CO-15/16).

## Free checker page (lead magnet)

`GET /e-rechnung-pruefen` serves `public/e-rechnung-pruefen.html`: a public German
landing page ("E-Rechnung pruefen") with drag and drop, a full validation report and a
PrintFlow call to action pointing at the demo key flow. No login, SEO meta tags included.
`/pruefen` redirects there.

## Deployment notes

- New dependency: `@xmldom/xmldom` (pure JS). Run `npm install` after deploying `package.json`.
- The parse endpoint reuses `pdfjs-dist` (already a dependency) for attachment extraction.
  The "Cannot polyfill DOMMatrix" warnings pdfjs prints once at startup are harmless.
- Rebuild the frontend after deploying: `cd app/designer && npm run build`.
- The E-Invoice tab gained mapping groups for VAT category, discounts and charges,
  delivery (ship-to), prepaid and rounding. Existing templates keep working unchanged.
- The home toolbar has a new "E-Invoicing" button opening the About page; the free
  checker links back to `/designer/`, where the demo key request captures leads.
