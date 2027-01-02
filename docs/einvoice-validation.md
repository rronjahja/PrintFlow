# E-invoices: ZUGFeRD 2.3 / Factur-X on PDF/A-3b

What PrintFlow creates and checks, the results of the official validators, and how to repeat them.
Two files made by the real pipeline are in `docs/samples/`.

## Issuing

`POST /api/v1/templates/{id or name}/generate` on a template whose e-invoice is switched on returns

- a **PDF/A-3b** document (embedded fonts, sRGB output intent, PDF/A identification in XMP),
- inside it the **XML** of the invoice (UN/CEFACT CII, EN 16931) with the relationship `Alternative`
  (`Data` in the profile `MINIMUM`), the `/AF` entry of the document and the Factur-X extension in XMP,
- the same XML separately in `einvoice.xmlBase64` and the result of the check in `einvoice.preflight`.

`POST /api/v1/templates/{id or name}/einvoice.xml` returns the XML alone, as `application/xml` or with
`?format=json` in a JSON answer. It needs the same key and counts like `generate`.

| Profile | For |
|---|---|
| `EN16931` | the usual one: ZUGFeRD / Factur-X between companies |
| `XRECHNUNG` | public authorities; also needs business process, contact of the seller, electronic addresses and, where asked for, the Leitweg-ID |
| `BASIC` | fewer details, still a full invoice |
| `MINIMUM` | only the totals; does not replace the invoice |

The file in the PDF is called `xrechnung.xml` in the profile `XRECHNUNG` and `factur-x.xml` in all others.
ZUGFeRD is not XRechnung: an authority that asks for XRechnung usually wants the XML alone, from the
second address above.

**Nothing wrong leaves the server.** An invoice that violates EN 16931 is refused with
`EINVOICE_PREFLIGHT_FAILED` and the list of the rules. Totals and VAT amounts in the XML are always
computed from the lines, so BR-CO-10 to BR-CO-17 and BR-45 hold by construction.

The PDF looks the same as without the e-invoice: PDF/A demands embedded fonts, so Helvetica, Times and
Courier are replaced by Liberation Sans, Tinos and Cousine, and every word keeps its place. Signs that
these do not have come from DejaVu.

## Results of the official validators

Each case was checked with the KoSIT validation tool 1.5.0 and the XRechnung 3.0.2 configuration
(2025-07-10):

| Case | Covers | KoSIT |
|---|---|---|
| Standard, 19 % and 7 % | several VAT rates | ACCEPTABLE |
| Credit note | type code 381 | ACCEPTABLE |
| Reverse charge | category AE, VATEX-EU-AE, VAT ID of the buyer | ACCEPTABLE |
| Delivery within the EU | category K, country of delivery BT-80, date of delivery (BR-IC-11) | ACCEPTABLE |
| Export | category G, VATEX-EU-G | ACCEPTABLE |
| Exempt | category E with an own reason | ACCEPTABLE |
| Discount and shipping | BG-20, BG-21, VAT basis per rate (BR-45), BR-CO-11, 12, 13 | ACCEPTABLE |
| Prepaid and rounding | BT-113, BT-114, BR-CO-16 | ACCEPTABLE |

PDF/A-3b with veraPDF, through Mustang 2.20.0:

```
ValidationResult [flavour=3b, assertions=[], isCompliant=true]
```

Rules of EN 16931 through Mustang 2.20.0: 162 rules applied, none failed.

To repeat it, save the PDF and the XML of an answer and run:

```powershell
java -jar Mustang-CLI-2.20.0.jar --action validate --source einvoice.pdf --no-notices
java -jar validationtool-1.5.0-standalone.jar -s scenarios.xml -r <folder of the XRechnung configuration> factur-x.xml
```

## Receiving

`POST /api/v1/einvoice/parse` reads a ZUGFeRD or Factur-X **PDF** or an **XML** (CII or UBL, so both kinds
of XRechnung). Send the file as it is (`Content-Type: application/pdf` or `application/xml`) or as JSON:
`{ "contentBase64": "...", "fileName": "..." }`.

The answer contains the name of the embedded file, syntax and profile, the whole invoice (parties, dates,
lines, discounts and charges, VAT, totals) and a check of the stated amounts against the rules of EN 16931.

| Error | Meaning |
|---|---|
| `NO_EMBEDDED_XML` | an ordinary PDF, not an e-invoice |
| `INVALID_PDF`, `INVALID_XML` | the file is damaged |
| `UNSUPPORTED_XML` | XML, but no invoice in CII or UBL |

Nothing is stored. One visitor can check 60 files an hour (`EINVOICE_PARSE_RATE_MAX`).

The public page for it is `/e-rechnung-pruefen` (also `/pruefen`): a file is dropped there and the page
shows whether it is an e-invoice and what is in it. It works without a key.
`POST /api/v1/einvoice/check` does the same for the data of a template in the designer.
