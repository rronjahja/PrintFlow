# PrintFlow E-Invoice — ZUGFeRD 2.3 / Factur-X on PDF/A-3b

Validation evidence and deployment notes for the e-invoice feature.
Sample artifacts produced by the actual generation pipeline are in `docs/samples/`.

## What it produces

`POST /api/v1/templates/{id}/generate` on a template with `layout.einvoice.enabled = true` returns:

- a **PDF/A-3b** document (embedded fonts, sRGB OutputIntent, PDF/A XMP identification)
- **`factur-x.xml`** (UN/CEFACT CII, EN 16931) embedded with `AFRelationship /Alternative`,
  the document-level `/AF` array and the Factur-X XMP extension schema
- the XML separately in `einvoice.xmlBase64` + the preflight report in `einvoice.preflight`

Profiles: `MINIMUM`, `BASIC`, `EN16931` (default), `XRECHNUNG` (adds BT-23 business process,
seller contact BT-41/42/43, electronic addresses BT-34/BT-49, Leitweg-ID checks).

**Compliance guarantee:** a non-preview generate that violates EN 16931 fails with
`EINVOICE_PREFLIGHT_FAILED` and the exact rule list — a non-compliant invoice cannot leave the pipeline.
Totals and per-rate VAT breakdowns in the XML are always computed from the line items, so the
calculation rules BR-CO-10…16 hold by construction.

## Validation results (sample in docs/samples/, generated through the API + MySQL)

### veraPDF (PDF/A-3b conformance) — via Mustang 2.20.0
```
ValidationResult [flavour=3b, totalAssertions=2736, assertions=[], isCompliant=true]
<summary status="valid"/>
```

### EN 16931 schematron (KoSIT rule set) — via Mustang 2.20.0
```
<profile>urn:cen.eu:en16931:2017</profile>
<rules><fired>115</fired><failed>0</failed></rules>
<summary status="valid"/>
```

### KoSIT validation tool 1.5.0 + XRechnung 3.0.2 configuration (2025-07-10)
```
|File                  |Schema |Schematron|Acceptance|
|e2e-factur-x.xml      |   Y   |    Y     |ACCEPTABLE|
Validation successful!
```
The XRECHNUNG profile was additionally validated against the XRechnung CIUS scenario
(BR-DE rules): `Schema Y · Schematron Y · ACCEPTABLE`.

Re-run anytime:
```
java -jar Mustang-CLI-2.20.0.jar --action validate --source einvoice.pdf --no-notices
java -jar validationtool-1.5.0-standalone.jar -s scenarios.xml -r <xrechnung-config-dir> factur-x.xml
```

## Deployment notes

- New dependency: `dejavu-fonts-ttf` (pure npm package, no binaries — works on shared cPanel).
  Run `npm install` after deploying `package.json`.
- PDF/A forbids non-embedded fonts: in e-invoice / PDF/A mode Helvetica is replaced by Liberation
  Sans (same widths, so the e-invoice looks exactly like the preview), Times and Courier by DejaVu.
- The embedded file is called `xrechnung.xml` in the XRECHNUNG profile and `factur-x.xml` in all others.
- Side effect worth knowing: the existing `layout.output.pdfA` toggle now also produces genuinely
  conformant PDF/A-3b (it previously emitted unembedded standard fonts and an invalid CIDSet,
  which veraPDF rejected).
- The e-invoice path always renders with the pdfkit engine, regardless of `PDF_ENGINE`.
- `POST /api/v1/einvoice/check` is stateless (writes nothing) and allowlisted for the anonymous
  showcase, so the Designer's E-Invoice tab works for every visitor.

## Tests

- `node test-einvoice.js` — renders a sample e-invoice without a database (`/tmp/einvoice.pdf` + XML)
- `node test-e2e-einvoice.js` — full path against MySQL: generate → einvoice block,
  compliance-guard failure (`EINVOICE_PREFLIGHT_FAILED`), stateless check
