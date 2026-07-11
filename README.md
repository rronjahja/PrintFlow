# PrintFlow — self-hosted web application (Node.js + MySQL)

A complete, standalone deployment of PrintFlow: the drag-and-drop PDF form designer
and generation service. React frontend, Express backend, MySQL database. No cloud
platform dependencies — runs on any server with Node.js 18+ and MySQL/MariaDB.

```
webapp/
├── server.js                  Express server: JSON API + serves the designer UI
├── package.json               backend dependencies (express, mysql2, pdfkit, …)
├── .env.example               all configuration (copy to .env)
├── db/schema.sql              MySQL schema (8 tables)
├── scripts/init-db.js         applies the schema:  npm run db:init
├── itest.js                   integration suite (27 checks) — node itest.js
├── lib/                       application logic
│   ├── db.js                  MySQL data layer (pool, query builders, transactions)
│   ├── odata-shim.js          the JSON API the designer calls (templates, versions, …)
│   ├── pdfkit-renderer.js     PDF engine (text auto-fit + reflow, wrapping table rows)
│   ├── html-renderer.js       live HTML preview renderer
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
5. **Verify (optional)** — with the server running: `node itest.js` → 27 checks.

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
| `PDF_API_KEY` | — | if set, `/api/v1/templates/*` and `/api/v1/render-html` require the `x-api-key` header |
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
