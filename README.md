# PrintFlow — self-hosted web application (Node.js + MySQL)

A complete, standalone deployment of PrintFlow: the drag-and-drop PDF form designer
and generation service. React frontend, Express backend, MySQL database. No cloud
platform dependencies — runs on any server with Node.js 20+ and MySQL/MariaDB.

```
webapp/
├── server.js                  Express server: JSON API + serves the designer UI
├── package.json               backend dependencies (express, mysql2, pdfkit, …)
├── .env.example               all configuration (copy to .env)
├── db/schema.sql              MySQL schema (8 tables)
├── scripts/init-db.js         applies the schema:  npm run db:init
├── lib/                       application logic
│   ├── db.js                  MySQL data layer (pool, query builders, transactions)
│   ├── odata-shim.js          the JSON API the designer calls (templates, versions, …)
│   ├── pdfkit-renderer.js     PDF engine (text auto-fit + reflow, wrapping table rows)
│   ├── pdf-doc.js             drawing surface: PDF, or SVG pages for the live preview
│   ├── html-renderer.js       live preview (same renderer as the PDF)
│   ├── safe-fetch.js          outgoing requests, blocked for internal addresses
│   ├── rate-limit.js          request limits for the public endpoints
│   ├── demo-keys.js           owner, demo keys, visitors: workspaces and limits
│   ├── binding-resolver.js    data binding + formatting (locales, currency, dates)
│   ├── layout-validator.js    layout validation
│   ├── element-rules.js       conditional render rules
│   ├── table-layout.js        table geometry + pagination
│   ├── generation.js          generation orchestrator (logs, rate limit, file names)
│   ├── rules.js / actions.js  business rules engine
│   ├── pdf-import.js          "import a PDF → editable template" extraction
│   └── …                      expr, errors, datasource, delivery, seed
├── samples/                   sample invoice template (seeded on first start)
└── app/designer/              React frontend (views, CSS, TypeScript)
    ├── index.html             entry page
    ├── vite.config.ts         build config (served at /designer)
    ├── package.json           frontend dependencies (react, dnd-kit, vite)
    ├── public/                favicon32.svg, logo.svg, logo_light.svg  ← replace with your brand files
    ├── src/App.tsx            template list, app menu (theme/language), shell
    ├── src/components/        Designer, Canvas, PropertiesPanel, DataPanel, PreviewPane, …
    ├── src/styles/            tokens.css, shell.css, canvas.css, panel.css, dark.css, …
    ├── src/core/              api client, types, state, theme
    └── dist/                  pre-built UI (included — rebuild with npm run build)
```

## Run it (5 steps)

1. **Database** — MySQL 8.x or MariaDB 10.6+:
   ```sql
   CREATE DATABASE printflow CHARACTER SET utf8mb4;
   CREATE USER 'printflow'@'%' IDENTIFIED BY '<password>';
   GRANT ALL PRIVILEGES ON printflow.* TO 'printflow'@'%';
   ```
2. **Configure** — `cp .env.example .env`, set `MYSQL_*`. Keep `PDF_ENGINE=pdfkit`
   (no Chromium needed).
3. **Install + schema** — `npm install && npm run db:init`
4. **Start** — `npm start` → open **http://localhost:4004/designer/**
   (a sample invoice template is seeded on first start; disable with `SEED=false`).

### Frontend development
The UI ships pre-built in `app/designer/dist`. To change it:
```bash
cd app/designer
npm install
npm run dev      # dev server with hot reload, proxies API to :4004
npm run build    # production build → dist/, served by server.js at /designer
```

## Configuration (.env)
| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 4004 | HTTP port |
| `MYSQL_HOST/PORT/USER/PASSWORD/DATABASE` | localhost/3306/printflow | DB connection |
| `MYSQL_POOL` | 10 | connection pool size |
| `PDF_ENGINE` | pdfkit | `pdfkit` (recommended) or `chromium` (needs Playwright) |
| `PUBLIC_DEMO` | true | visitors without a key get a read-only showcase. `false` = private install, no key needed |
| `PDF_API_KEY` | | your own key: full access to the `default` workspace, sent as `x-api-key` or entered under "Insert API Key" |
| `PREVIEW_STAMP` | PREVIEW | text across the free previews of demo keys. Empty = no stamp |
| `PDF_TIMEZONE` | server | time zone for dates, e.g. `Europe/Berlin` |
| `DEMO_MAX_GENERATIONS` / `DEMO_MAX_TEMPLATES` | 50 / 5 | limits of a demo key |
| `DEMO_REQUIRE_APPROVAL` | false | hold new keys back until you approve them |
| `ADMIN_EMAIL` / `ADMIN_TOKEN` | | who is told about key requests / opens the console `/api/v1/admin/demo-keys?token=...` |
| `PUBLIC_URL` / `APP_URL` | | addresses used in emails |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | | outgoing mail |
| `PDF_RATE_LIMIT` | 0 | generations/minute per tenant (0 = unlimited) |
| `SEED` | true | seed the sample template on first start |

## API surface
- **Designer API** (used by the UI): `/odata/v4/template/*` (templates, versions,
  publish/draft/duplicate actions, blocks, audit events), `/odata/v4/asset/Assets`,
  `/odata/v4/log/GenerationLogs`.
- **Runtime API** (for your integrations):
  `POST /api/v1/templates/:idOrName/generate` `{ data, version?, fileName? }` → base64 PDF ·
  `POST /api/v1/templates/:idOrName/validate` ·
  `POST /api/v1/template-versions/:id/preview` ·
  `POST /api/v1/render-html` ·
  `POST /api/v1/templates/import` (PDF body → editable template) ·
  `POST/GET /api/v1/assets` · `GET /api/v1/health` · `GET /api/v1/metrics` ·
  rules under `/api/v1/rules` and `/api/v1/templates/:id/rules`.

## Production notes
- Put the server behind a reverse proxy (nginx/Caddy) for TLS. Add SSO there if you
  need login; the app itself ships with optional API-key protection on the runtime API.
- Documents are **not stored**: generation returns the PDF to the caller (stateless).
- Published template versions are immutable; changes go through new draft versions.
