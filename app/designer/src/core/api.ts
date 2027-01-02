import { t } from './i18n';
import { notify } from './notify';
import type { AssetMeta, Block, Layout, Template, TemplateVersion, VersionEvent } from './types';

/** All requests to the server. Errors are thrown with the text the server gave, plus code and details. */
export type ApiError = Error & { code?: string; details?: { message?: string; binding?: string; windowId?: string; elementId?: string }[]; status?: number };

const ODATA = '/odata/v4/template';

/* ── the key of the visitor ──────────────────────────────────────────── */
const DEMO_KEY_STORAGE = 'printflow-demo-key';
export function getDemoKey(): string | null {
  try { return localStorage.getItem(DEMO_KEY_STORAGE); } catch { return null; } // blocked site data
}
export function setDemoKey(key: string | null) {
  if (key) localStorage.setItem(DEMO_KEY_STORAGE, key);
  else { localStorage.removeItem(DEMO_KEY_STORAGE); localStorage.removeItem('printflow-demo-exhausted'); }
  notifyDemoChange();
}
const EXHAUSTED_FLAG = 'printflow-demo-exhausted';

/** Key added, removed or spent: everything showing licence state re-reads itself. */
export const DEMO_CHANGE_EVENT = 'printflow-demo-change';
export function notifyDemoChange() {
  try { window.dispatchEvent(new Event(DEMO_CHANGE_EVENT)); } catch { /* SSR */ }
}

/** Why nothing can be changed: no key, or all PDFs of the key are used. Mirrors the server, which decides. */
export function lockedBecause(): 'visitor' | 'spent' | null {
  if (!publicDemo) return null;
  if (!getDemoKey()) return 'visitor';
  try { return localStorage.getItem(EXHAUSTED_FLAG) === '1' ? 'spent' : null; } catch { return null; }
}
export const isReadOnly = (): boolean => lockedBecause() !== null;

/** False on a private install (PUBLIC_DEMO=false): nobody needs a key there. */
let publicDemo = true, keyNeeded = true;
/** What a free key includes. */
export const offer = { generations: 50, templates: 5 };
export async function loadMode(): Promise<void> {
  try {
    const res = await fetch('/api/v1/demo-keys/mode');
    if (!res.ok) return;
    const m = await res.json();
    publicDemo = m.publicDemo !== false;
    keyNeeded = m.keyNeeded ?? publicDemo;
    if (m.maxGenerations) Object.assign(offer, { generations: m.maxGenerations, templates: m.maxTemplates });
  } catch { /* server not reachable: the list shows that error */ }
}
export function isPublicDemo(): boolean { return publicDemo; }
/** Do other systems need a key to get documents from this server? */
export function isKeyNeeded(): boolean { return keyNeeded; }

function demoHeaders(): Record<string, string> {
  const k = getDemoKey();
  return k ? { 'x-demo-key': k } : {};
}

export interface DemoUsage {
  status?: string;
  exhausted?: boolean;
  firstName: string;
  lastName: string;
  email: string;
  company?: string | null;
  licensedTo?: string;
  /** the operator's own key: no limits, max is 0 */
  unlimited?: boolean;
  generations: { used: number; max: number };
  templates: { used: number; max: number };
}

/** The saved key was rejected by the server (as opposed to: the server did not answer). */
export class InvalidKeyError extends Error {}

/** Request a new demo key; the key is emailed to the address. */
export async function requestDemoKey(input: {
  firstName: string; lastName: string; email: string; company?: string; /** of the mail */ lang?: string;
}): Promise<{ requested: boolean; delivered?: boolean; /** somebody looks at the request first */ pending?: boolean; apiKey?: string; note?: string }> {
  return http('/api/v1/demo-keys/request', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

/** Validates a key and returns live usage. Pass a key to test it before saving. */
export async function getDemoUsage(key?: string): Promise<DemoUsage> {
  const res = await fetch('/api/v1/demo-keys/me', {
    credentials: 'include',
    headers: key ? { 'x-demo-key': key } : demoHeaders()
  });
  const body = await res.json().catch(() => null);
  if (res.status === 401) throw new InvalidKeyError(body?.error?.message ?? 'This API key is not valid.');
  if (!res.ok) throw new Error(body?.error?.message ?? `The server answered with an error (${res.status}).`);
  const usage = body as DemoUsage;
  try {
    const spent = usage.exhausted ?? (usage.generations.used >= usage.generations.max);
    const was = localStorage.getItem(EXHAUSTED_FLAG) === '1';
    localStorage.setItem(EXHAUSTED_FLAG, spent ? '1' : '0');
    if (spent !== was) notifyDemoChange();
  } catch { /* private mode */ }
  return usage;
}

async function http<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await send(url, {
    credentials: 'include',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      ...demoHeaders(),
      ...(init?.headers || {})
    },
    ...init
  });

  if (res.status === 401) {
    const errBody = await res.clone().json().catch(() => null);
    if (errBody?.error?.code === 'INVALID_DEMO_KEY') {
      // several requests can fail at once: say it only the first time
      if (getDemoKey()) { setDemoKey(null); notify('error', t('Your key is not valid any more'), t('You see the examples now. Enter another key with "I have a key", or write to info@invasoft.io.')); }
      throw new Error(t('Your key is not valid any more'));
    }
    // stay on the page: leaving it would throw away unsaved work
    throw new Error(errBody?.error?.message ?? 'This action needs an API key.');
  }

  const text = await res.text();
  let body = null;
  // a proxy in front of the server answers with HTML when the server is not running
  try { body = text ? JSON.parse(text) : null; } catch { if (res.ok) throw new Error('The server gave an answer that could not be read. Please reload the page.'); }

  if (!res.ok) {
    const err = body?.error || {};
    const e = new Error(err.message || (res.status >= 502 ? 'The server is not reachable at the moment. Please try again in a minute.' : `${res.status} ${res.statusText}`)) as ApiError;
    Object.assign(e, { code: err.code, details: err.details, status: res.status });
    throw e;
  }

  return body as T;
}

export async function listTemplates(): Promise<Template[]> {
  const r = await http<{ value: Template[] }>(
    `${ODATA}/Templates?$expand=versions($orderby=version desc)&$orderby=name`
  );
  return r.value;
}

/** fetch() says "Failed to fetch" when there is no connection; people need to know what that means. */
async function send(url: string, init?: RequestInit): Promise<Response> {
  try { return await fetch(url, init); } catch { throw Object.assign(new Error('No connection to the server. Please check your internet connection.'), { code: 'OFFLINE' }); }
}

/** Reads a PDF and makes an editable template of it. */
export async function importTemplatePdf(
  file: File,
  name: string
): Promise<{ templateId: string; versionId: string; name: string; stats: Record<string, number> }> {
  const res = await send(`/api/v1/templates/import?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { ...demoHeaders(), 'Content-Type': 'application/pdf' },
    body: file
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error?.message ?? msg; } catch { /* keep status */ }
    throw new Error(/^\d+$/.test(msg) ? `The server answered with an error (${msg}).` : msg);
  }
  return res.json();
}

export interface VersionContent { layoutJson?: string; sampleDataJson?: string; sampleDatasets?: string; modifiedAt?: string }
/** The layout and data of one version; lists never contain them. */
export async function getVersionContent(versionId: string): Promise<VersionContent> {
  return http(`${ODATA}/TemplateVersions(${versionId})?$select=ID,layoutJson,sampleDataJson,sampleDatasets,modifiedAt`);
}

export async function getTemplate(id: string): Promise<Template> {
  return http<Template>(`${ODATA}/Templates(${id})?$expand=versions($orderby=version desc)`);
}

/** A new template with its first draft. */
export async function createTemplate(input: { name: string; documentType: string | null; layout: Layout; data: unknown; fileNamePattern?: string | null; defaultLocale?: string | null }): Promise<Template> {
  const t = await http<Template>(`${ODATA}/Templates`, {
    method: 'POST',
    body: JSON.stringify({ name: input.name, documentType: input.documentType, fileNamePattern: input.fileNamePattern, defaultLocale: input.defaultLocale })
  });
  await http<TemplateVersion>(`${ODATA}/TemplateVersions`, {
    method: 'POST',
    body: JSON.stringify({ template_ID: t.ID, layoutJson: JSON.stringify(input.layout, null, 2), sampleDataJson: JSON.stringify(input.data ?? {}, null, 2) })
  });
  return t;
}

/**
 * Saves a draft. `base` is the time of the last save this window knows; the server refuses
 * (code CONFLICT) when somebody else has saved since. Returns the new time.
 */
export async function saveVersion(id: string, v: { layoutJson: string; sampleDataJson: string; sampleDatasets: string }, base?: string): Promise<string | undefined> {
  const r = await http<{ modifiedAt?: string }>(`${ODATA}/TemplateVersions(${id})`, { method: 'PATCH', body: JSON.stringify({ ...v, ...(base ? { baseModifiedAt: base } : {}) }) });
  return r.modifiedAt;
}
export const deleteVersion = (id: string): Promise<void> => http(`${ODATA}/TemplateVersions(${id})`, { method: 'DELETE' });

export async function publishVersion(templateVersionId: string): Promise<TemplateVersion> {
  return http<TemplateVersion>(`${ODATA}/publishTemplateVersion`, {
    method: 'POST',
    body: JSON.stringify({ templateVersionId })
  });
}

export async function createDraft(templateId: string): Promise<TemplateVersion> {
  return http<TemplateVersion>(`${ODATA}/createNewDraftVersion`, {
    method: 'POST',
    body: JSON.stringify({ templateId })
  });
}

/** Name, kind, file name, language. */
export const updateTemplate = (id: string, patch: Partial<Pick<Template, 'name' | 'description' | 'documentType' | 'fileNamePattern' | 'defaultLocale'>>): Promise<Template> =>
  http(`${ODATA}/Templates(${id})`, { method: 'PATCH', body: JSON.stringify(patch) });

export async function duplicateTemplate(templateId: string): Promise<Template> {
  return http<Template>(`${ODATA}/duplicateTemplate`, {
    method: 'POST',
    body: JSON.stringify({ templateId })
  });
}

export async function deleteTemplate(templateId: string): Promise<void> {
  await http(`${ODATA}/Templates(${templateId})`, { method: 'DELETE' });
}

/** The PDF of a version, drafts included, and what had to be left out (rows that did not fit, missing pictures). */
export async function previewPdf(versionId: string, data?: unknown, locale?: string): Promise<{ url: string; fileName: string; warnings: string[]; size: number }> {
  const r = await http<{ contentBase64: string; fileName: string; warnings?: string[] }>(`/api/v1/template-versions/${versionId}/preview`, { method: 'POST', body: JSON.stringify({ ...(data ? { data } : {}), ...(locale ? { locale } : {}) }) });
  const bytes = Uint8Array.from(atob(r.contentBase64), (c) => c.charCodeAt(0));
  return { url: URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), fileName: r.fileName || 'preview.pdf', warnings: r.warnings ?? [], size: bytes.length };
}

const pictures = new Map<string, string>(); // version and time of the last change -> SVG
/** The first page as SVG. */
export async function thumbnail(version: Pick<TemplateVersion, 'ID' | 'modifiedAt'>): Promise<string> {
  const key = `${version.ID}:${version.modifiedAt}`, known = pictures.get(key);
  if (known) return known;
  const { svg } = await http<{ svg: string }>(`/api/v1/template-versions/${version.ID}/thumbnail`);
  if (pictures.size > 200) pictures.clear();
  pictures.set(key, svg);
  return svg;
}
export const getStarter = (key: string, lang: string): Promise<import('./kit').Starter> => http(`/api/v1/starters/${key}?lang=${lang}`);
export const starterThumbnail = async (key: string, lang: string): Promise<string> => {
  const id = `${key}:${lang}`;
  if (!pictures.has(id)) pictures.set(id, (await http<{ svg: string }>(`/api/v1/starters/${key}/thumbnail?lang=${lang}`)).svg);
  return pictures.get(id)!;
};

/** Every page as SVG, drawn like the PDF, of a layout that is not saved yet. */
export async function renderHtml(layout: unknown, data: unknown, locale?: string): Promise<{ html: string; pages: number; warnings?: string[] }> {
  return http('/api/v1/render-html', { method: 'POST', body: JSON.stringify({ layout, data, locale }) });
}

export async function listBlocks(): Promise<Block[]> {
  const r = await http<{ value: Block[] }>(`${ODATA}/Blocks?$orderby=name`);
  return r.value;
}
export async function saveBlock(name: string, windowJson: string): Promise<Block> {
  return http<Block>(`${ODATA}/Blocks`, { method: 'POST', body: JSON.stringify({ name, windowJson, tenantId: 'default' }) });
}
export async function deleteBlock(id: string): Promise<void> {
  await http(`${ODATA}/Blocks(${id})`, { method: 'DELETE' });
}

export async function listAssets(): Promise<AssetMeta[]> {
  const r = await http<{ value: AssetMeta[] }>(`/odata/v4/asset/Assets?$select=ID,fileName,mimeType,size&$orderby=fileName`);
  return r.value;
}
export async function uploadAsset(fileName: string, mimeType: string, contentBase64: string): Promise<AssetMeta> {
  return http('/api/v1/assets', { method: 'POST', body: JSON.stringify({ fileName, mimeType, contentBase64 }) });
}
export const assetUrl = (id: string) => `/api/v1/assets/${id}`;
export const deleteAsset = (id: string): Promise<void> => http(`/odata/v4/asset/Assets(${id})`, { method: 'DELETE' });

export async function listEvents(versionId: string): Promise<VersionEvent[]> {
  const r = await http<{ value: VersionEvent[] }>(
    `${ODATA}/VersionEvents?$filter=templateVersion_ID eq ${versionId}&$orderby=createdAt desc`
  );
  return r.value;
}

/* ── business rules, statistics, data sources ───────────────────────── */

export interface Rule {
  ID?: string; name: string; ownerTemplateId?: string | null; priority: number; condition: string;
  actionType: 'use-template' | 'set-variable' | 'set-asset'; configJson?: string | null; active: boolean; stopProcessing: boolean;
}
export const listRules = async (templateId?: string): Promise<Rule[]> => (await http<{ rules: Rule[] }>(templateId ? `/api/v1/templates/${templateId}/rules` : '/api/v1/rules')).rules;
export const saveRule = (templateId: string, rule: Rule, config: unknown): Promise<unknown> => http(`/api/v1/templates/${templateId}/rules`, { method: 'POST', body: JSON.stringify({ ...rule, config }) });
export const applyRule = (templateId: string, ruleId: string): Promise<unknown> => http(`/api/v1/templates/${templateId}/rules/${ruleId}`, { method: 'PUT', body: '{}' });
export const unlinkRule = (templateId: string, ruleId: string): Promise<unknown> => http(`/api/v1/templates/${templateId}/rules/${ruleId}`, { method: 'DELETE' });
export const deleteRule = (ruleId: string): Promise<unknown> => http(`/api/v1/rules/${ruleId}`, { method: 'DELETE' });

export interface LogRow { ID: string; status: string; durationMs?: number | null; createdAt?: string; errorCode?: string | null; errorMessage?: string | null; template_ID?: string | null }
export const listLogs = async (): Promise<LogRow[]> => (await http<{ value: LogRow[] }>('/odata/v4/log/GenerationLogs?$select=ID,status,durationMs,createdAt,errorCode,errorMessage,template_ID&$orderby=createdAt desc&$top=1000')).value;

export const datasource = <T>(body: Record<string, unknown>): Promise<T> => http('/api/v1/datasource', { method: 'POST', body: JSON.stringify(body) });

/* ── e-invoice (ZUGFeRD / Factur-X) ─────────────────────────────────── */

export interface EInvoiceFinding {
  rule: string;
  level: 'error' | 'warning';
  ok: boolean;
  message: string;
  /** German text, set by the public checker for problems */
  messageDe?: string;
  hint?: string;
}

export interface EInvoiceCheckResult {
  standard: string;
  profile: string;
  conformance: string;
  xmlFileName: string;
  xml: string;
  model: {
    number?: string;
    issueDate?: string;
    currency: string;
    seller?: string;
    buyer?: string;
    lines: number;
    totals: { lineTotal?: number; taxBasisTotal?: number; taxTotal?: number; grandTotal?: number; duePayable?: number };
    taxBreakdown: { category: string; rate: number; basis: number; tax: number }[];
  };
  preflight: {
    ok: boolean;
    rulesChecked: number;
    errors: EInvoiceFinding[];
    warnings: EInvoiceFinding[];
    checks: EInvoiceFinding[];
  };
}

/** Stateless EN 16931 compliance check for the current (unsaved) config + sample data. */
export async function einvoiceCheck(einvoice: unknown, data: unknown): Promise<EInvoiceCheckResult> {
  return http('/api/v1/einvoice/check', { method: 'POST', body: JSON.stringify({ einvoice, data }) });
}

/* ── e-invoice checker (receiving side) ─────────────────────────────── */

export interface ParsedParty {
  name?: string;
  street?: string;
  zip?: string;
  city?: string;
  country?: string;
  vatId?: string;
  taxNumber?: string;
  email?: string;
}

export interface ParsedTaxGroup {
  category?: string;
  rate?: number;
  basis?: number;
  tax?: number;
  exemptionReason?: string;
  exemptionReasonCode?: string;
}

export interface EInvoiceParseResult {
  source: { type: 'pdf' | 'xml'; fileName?: string; embeddedFileName?: string; attachments?: string[] };
  syntax: 'CII' | 'UBL';
  standard: string;
  guideline?: string;
  profile: string;
  profileLabel: string;
  typeCodeLabel?: string;
  ok: boolean;
  invoice: {
    number?: string;
    typeCode?: string;
    issueDate?: string;
    dueDate?: string;
    deliveryDate?: string;
    currency?: string;
    buyerReference?: string;
    seller: ParsedParty;
    buyer: ParsedParty;
    payment: { iban?: string; bic?: string };
    lines: { id: string; name?: string; quantity?: number; unit?: string; unitPrice?: number; netAmount?: number; taxCategory?: string; taxPercent?: number }[];
    allowances: { amount?: number; reason?: string }[];
    charges: { amount?: number; reason?: string }[];
    taxBreakdown: ParsedTaxGroup[];
    totals: {
      lineTotal?: number; allowanceTotal?: number; chargeTotal?: number;
      taxBasisTotal?: number; taxTotal?: number; rounding?: number;
      grandTotal?: number; prepaid?: number; duePayable?: number;
    };
  };
  findings: {
    ok: boolean;
    rulesChecked: number;
    errors: EInvoiceFinding[];
    warnings: EInvoiceFinding[];
    checks: EInvoiceFinding[];
  };
}

/** Sends an incoming invoice (PDF or XML) to the stateless parse endpoint. */
export async function parseEInvoiceFile(file: File): Promise<EInvoiceParseResult> {
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  const res = await fetch(`/api/v1/einvoice/parse?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': isPdf ? 'application/pdf' : 'application/xml' },
    body: file
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || (body && body.error)) {
    const err = (body && body.error) || {};
    const e = new Error(err.message || `The server answered with an error (${res.status}).`) as Error & { code?: string; messageDe?: string };
    e.code = err.code;
    e.messageDe = err.messageDe;
    throw e;
  }
  return body as EInvoiceParseResult;
}
