# PrintFlow

Designer and API for PDF documents: invoices, delivery notes, letters, labels, certificates.
People design a template in the browser, your system sends the data as JSON and gets the PDF back,
on request as an e-invoice (ZUGFeRD / Factur-X, EN 16931). Runs on any server with Node.js 20 or
newer and MySQL 8 or MariaDB 10.6. Documents are not stored on the server.

## Folders

```
server.js                  Express server: the API and the files of the designer
db/schema.sql              database schema (10 tables), applied with: npm run db:init
scripts/init-db.js         applies the schema, can be run again after every update
lib/                       the server
  db.js                    database access
  odata-shim.js            the API the designer uses (templates, versions, blocks, files)
  generation.js            data + template = document, with rules, checks and file names
  pdfkit-renderer.js       draws the PDF and the live preview
  paginate.js              pages: tables over several pages, sections that grow with their texts
  table-layout.js          heights of rows, page breaks of tables
  pdf-doc.js               drawing surface for PDF and SVG
  fonts.js                 the built-in typefaces
  style.js                 colors, gradients, shapes, icons
  binding-resolver.js      fields of the data and their formats
  text-fields.js           fields inside texts: {{invoice.date | date}}
  element-rules.js         conditions of sections and elements
  rules.js                 business rules: another template, another value, stop
  layout-validator.js      checks a layout before it is published or printed
  clean-layout.js          brings a layout into order that was written by hand or by a program
  zugferd.js               writes e-invoices, checks them against EN 16931
  einvoice-parse.js        reads and checks received e-invoices
  pdf-import.js            turns a PDF into a template: blocks of text, tables with sample data, fields, shapes, pictures
  pdf-read.js              reads the pages of a PDF: texts, shapes, drawings and pictures with their places
  picture.js               writes PNG files and turns drawings into pictures, without a native library
  demo-keys.js, mailer.js  free keys, limits, approval, emails
  starters.js              the ready-made designs in samples/starters
  datasource.js, safe-fetch.js   sample data from a web address or an OData service
samples/starters/          18 ready-made designs, one JSON file each, German and English
samples/demo-templates/    the example templates every free key starts with
app/designer/              the designer (React, TypeScript, Vite)
  src/i18n/de.ts           all German texts; the English ones are in the source
  dist/                    the built designer that server.js delivers
docs/                      e-invoices in detail, sample files
```

## Installing

Create the database:

```sql
CREATE DATABASE printflow CHARACTER SET utf8mb4;
CREATE USER 'printflow'@'localhost' IDENTIFIED BY '<password>';
GRANT ALL PRIVILEGES ON printflow.* TO 'printflow'@'localhost';
```

Create a file `.env` next to `server.js`, at least with the database (everything else is listed under
"Settings"):

```
MYSQL_HOST=localhost
MYSQL_USER=printflow
MYSQL_PASSWORD=<password>
MYSQL_DATABASE=printflow
```

Then:

```powershell
npm install
npm run db:init
npm run build
npm start
```

The designer is at http://localhost:4004/designer/. `npm run build` installs and builds the designer
in `app/designer`. For development with instant reload run `npm run dev` in `app/designer`; it passes
the API calls on to port 4004.

### On cPanel (Passenger)

1. Build on your computer with `npm run build`.
2. Upload everything except `node_modules` and `.env`. Delete the folder `app/designer/dist` on the
   server first, so no old files stay behind.
3. In "Setup Node.js App": Node.js 20 or newer, start file `server.js`. Press "Run NPM Install".
4. Settings belong in "Environment variables" there. The file editor of cPanel writes Windows line
   ends, which can break a `.env` file.
5. Press "Restart". `https://<your address>/api/v1/health` shows whether the database answers.

After an update run `db:init` once, or import `db/schema.sql` in phpMyAdmin. Both can be repeated,
existing data stays.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 4004 | port of the server |
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | localhost, 3306, printflow | database |
| `MYSQL_POOL` | 10 | connections at the same time |
| `PUBLIC_DEMO` | true | visitors without a key see everything but change nothing. `false`: private installation, no key needed |
| `PDF_API_KEY` | | your own key with full access and without limits. In the public designer enter it with "I have a key"; in a private installation the API asks for it |
| `DEMO_MAX_GENERATIONS`, `DEMO_MAX_TEMPLATES` | 50, 5 | limits of a free key. The examples do not count |
| `DEMO_REQUIRE_APPROVAL` | false | a new key works only after you have approved it |
| `DEMO_REQUEST_RATE_MAX`, `DEMO_REQUESTS_TOTAL_PER_HOUR` | 5, 200 | key requests per visitor and hour, and altogether |
| `ADMIN_EMAIL`, `ADMIN_TOKEN` | | who hears about new keys; password of `/api/v1/admin/demo-keys?token=...` |
| `PUBLIC_URL`, `APP_URL` | | addresses used in emails |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | , 587, false | outgoing mail |
| `PREVIEW_STAMP` | PREVIEW | text across the previews of free keys. Empty: none |
| `PDF_TIMEZONE` | server | time zone of dates, e.g. `Europe/Berlin` |
| `PDF_RATE_LIMIT` | 0 | documents per minute and workspace, 0 is unlimited |
| `EINVOICE_PARSE_RATE_MAX` | 60 | checks of received e-invoices per visitor and hour |
| `MAX_ASSETS` | 50 | files a free key can keep |
| `ALLOW_PRIVATE_HOSTS` | | host names in your own network the server may fetch data and pictures from |
| `TRUST_PROXY` | 1 | number of proxies in front of the server |
| `SEED` | true | creates the sample template on the first start |

## Designing

- **German and English**, light and dark. The language follows the browser and can be changed in the
  settings menu.
- Start from one of 18 designs, an empty page, an existing PDF or a layout file. Ready-made blocks
  (letterhead, address, items, totals, payment with GiroCode, signatures ...) take the fields of your
  own sample data where they find them.
- **Tables** are as high as their rows. Totals, notes and signatures below follow the last row, also
  on the second or third page. Under "Sections below" you can keep them in their place instead.
- **Sections grow with their texts**, boxes around a text too, and what is below gives way. What finds no
  room any more stands on the next page, and the designer shows that page below the current one. Nothing
  is cut off without a word: if something does not fit, the designer, the publishing dialog and the
  answer of the API (`warnings`) say so.
- **What you see is the PDF**: lines break at the same word and letters stand at the same place, whatever
  fonts the computer has. The sample data only fill the design; with longer or shorter texts everything
  finds its place by itself, and nothing of that is written into the design.
- **Fonts**: Helvetica, Times and Courier, 12 more that come along (Inter, Roboto, Open Sans, Lato,
  Montserrat, Poppins, Playfair Display, Lora, EB Garamond, Roboto Mono, Dancing Script, Great Vibes),
  and your own as TTF or OTF. A character that a font lacks (✓, ★, Ж) comes from another one, in the designer
  and in the PDF.
- Another paper size or orientation adapts the whole design. Undo brings the old one back.
- Every change is saved by itself in the draft. Your systems get a new version only after "Publish".
  Old versions stay and can be compared and restored.
- An exported layout file contains the sample data, so it looks the same when it is imported.

Measures are shown in millimetres, points or inches; the files always contain points.

### Options of a section in the layout file

| Property | For | Meaning |
|---|---|---|
| `page`, `repeatOnEveryPage`, `lastPageOnly` | all | on one page, on every page, only on the last one |
| `grow` | tables, lists | continues on the next page |
| `flow` | tables, lists | as high as the rows; what is below follows the last row |
| `flow` | other sections | grows with its texts; what is below gives way |
| `fillPage` | tables, lists with `grow` | uses the whole page before it continues; what is below stays |
| `continueY` | tables, lists with `grow` | upper edge on the following pages, in points |
| `fixed` | all but tables and lists | keeps its place; longer texts above it go on to the next page instead (`"auto"`: until it is moved in the designer) |
| `itemsPerRow`, `columnGap` | lists | entries side by side, e.g. cards or labels |
| `visibleIf`, `rules` | all | conditions with the fields of the data |

A template without `flow` and `fillPage` prints exactly as before.

### Fields

`{{invoice.number}}` in a text, or `"binding": "invoice.number"`, shows a field of the data. Inside a list or
a table, names belong to the entry: `{{price}}` is the price of this line. `$doc.` in front of the name means
the document itself, for example `{{$doc.invoice.number}}` on every label of a list. The designer writes this
by itself when you drag a field of the document into a list. Values that start with `=` are calculated:
`"binding": "=quantity * price"`.

## API

Every request carries the key in the header `x-api-key` (free keys work in `x-demo-key` as well).
In a private installation without `PDF_API_KEY` no key is needed.

| Request | Answer |
|---|---|
| `POST /api/v1/templates/{id or name}/generate` with `{ "data": { ... } }` | `{ fileName, contentBase64, warnings, ... }`, optional: `version`, `fileName`, `locale` |
| `POST /api/v1/templates/{id or name}/validate` | which required fields are missing |
| `POST /api/v1/templates/{id or name}/einvoice.xml` | the XML of the e-invoice alone |
| `POST /api/v1/einvoice/parse` with a PDF or XML | content and check of a received e-invoice |
| `GET /api/v1/health` | state of server and database |
| `GET /api/v1/metrics` | numbers of documents and errors |

The tab "API" in the designer shows the complete request for a template, ready to copy into Postman,
ABAP, JavaScript or PowerShell, and can send it. Errors have the form `{ "error": { "code", "message", "details" } }`.
Business rules run before the required fields are checked, so a rule may fill a field or choose
another template.

E-invoices: see [docs/einvoice-validation.md](docs/einvoice-validation.md).

## Your own texts, designs and logo

- Designs: add a JSON file to `samples/starters` (structure in `lib/starters.js`), then restart.
- German texts: `app/designer/src/i18n/de.ts`, then `npm run build`.
- Logo and icons of the page: `app/designer/public`, then `npm run build`.
