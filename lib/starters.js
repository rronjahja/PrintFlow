'use strict';

/**
 * starters.js: the ready-made designs of the "New template" dialog.
 *
 * One JSON file per design in samples/starters:
 *   { "group", "order", "documentType", "fileNamePattern",
 *     "en": { "name", "description", "layout", "data" }, "de": { ... } }
 * One language is enough, and a language can have its own "fileNamePattern". Instead of "layout" and "data" a language can name files of
 * samples/demo-templates ("layoutFile", "dataFile"). New files are offered after a
 * restart, no code needed.
 */

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'samples', 'starters');
const EXAMPLES = path.join(__dirname, '..', 'samples', 'demo-templates');
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

let cache = null;
function load() {
  if (cache) return cache;
  cache = new Map();
  const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => /^[a-z0-9-]+\.json$/.test(f)) : [];
  for (const file of files) {
    const key = file.slice(0, -5);
    try {
      const s = json(path.join(DIR, file));
      const common = { key, group: s.group || 'Other', order: s.order || 100, documentType: s.documentType || null, fileNamePattern: s.fileNamePattern || null };
      const read = (t) => t && { ...common, ...(t.fileNamePattern ? { fileNamePattern: t.fileNamePattern } : {}), name: t.name, description: t.description || '', layout: t.layout || json(path.join(EXAMPLES, t.layoutFile)), data: t.data || json(path.join(EXAMPLES, t.dataFile)) };
      const en = read(s.en), de = read(s.de);
      cache.set(key, { en: en || de, de: de || en });
    } catch (e) { console.error(`[printflow] design samples/starters/${file} cannot be used:`, e.message); }
  }
  return cache;
}

const pick = (lang) => (lang === 'de' ? 'de' : 'en');
const list = (lang) => [...load().values()].map((s) => s[pick(lang)]).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
  .map(({ layout, data: _d, order: _o, ...s }) => ({ ...s, page: { format: layout.page.format, orientation: layout.page.orientation, width: layout.page.width, height: layout.page.height } }));
const get = (key, lang) => (load().get(key) || {})[pick(lang)] || null;

module.exports = { list, get };
