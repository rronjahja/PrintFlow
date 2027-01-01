import type { Template, TemplateVersion, ValidationResult } from './types';

/** Thin client over the CAP OData services and the runtime REST API. */

const ODATA = '/odata/v4/template';

/* ── demo API key (Pricing → Insert API Key) ─────────────────────────── */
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

/** Read-only when there is no key, or when the key's PDF quota is spent.
 *  Mirrors the server guard; the server is still the authority. */
export function isReadOnly(): boolean {
  if (!publicDemo) return false;
  if (!getDemoKey()) return true;
  try { return localStorage.getItem(EXHAUSTED_FLAG) === '1'; } catch { return false; }
}

/** False on a private install (PUBLIC_DEMO=false): nobody needs a key there. */
let publicDemo = true;
export async function loadMode(): Promise<void> {
  try {
    const res = await fetch('/api/v1/demo-keys/mode');
    if (res.ok) publicDemo = (await res.json()).publicDemo !== false;
  } catch { /* server not reachable: the list shows that error */ }
}
export function isPublicDemo(): boolean { return publicDemo; }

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
  firstName: string; lastName: string; email: string; company?: string;
}): Promise<{ requested: boolean; delivered: boolean; apiKey?: string; note?: string }> {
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
  if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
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
  const res = await fetch(url, {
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
      setDemoKey(null);
      window.location.reload();
      throw new Error('Demo key is no longer valid');
    }
    // stay on the page: leaving it would throw away unsaved work
    throw new Error(errBody?.error?.message ?? 'This action needs an API key.');
  }

  const text = await res.text();
  const body = text ? JSON.parse(text) : null;

  if (!res.ok) {
    const err = body?.error || {};
    const e = new Error(err.message || `${res.status} ${res.statusText}`) as Error & {
      code?: string;
      details?: unknown;
    };
    e.code = err.code;
    e.details = err.details;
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

/** Headline: upload a PDF, get back an auto-extracted editable template. */
export async function importTemplatePdf(
  file: File,
  name: string
): Promise<{ templateId: string; versionId: string; name: string; stats: Record<string, number> }> {
  const res = await fetch(`/api/v1/templates/import?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { ...demoHeaders(), 'Content-Type': 'application/pdf' },
    body: file
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try { msg = (await res.json()).error?.message ?? msg; } catch { /* keep status */ }
    throw new Error(msg);
  }
  return res.json();
}

/** Fetches one version's heavy JSON columns explicitly (LOBs are deferred on list/expand reads). */
export async function getVersionContent(versionId: string): Promise<{ layoutJson?: string; sampleDataJson?: string; sampleDatasets?: string }> {
  return http(`${ODATA}/TemplateVersions(${versionId})?$select=ID,layoutJson,sampleDataJson,sampleDatasets`);
}

export async function getTemplate(id: string): Promise<Template> {
  return http<Template>(`${ODATA}/Templates(${id})?$expand=versions($orderby=version desc)`);
}

export async function createTemplate(name: string, documentType: string): Promise<Template> {
  const t = await http<Template>(`${ODATA}/Templates`, {
    method: 'POST',
    body: JSON.stringify({ name, documentType })
  });
  await http<TemplateVersion>(`${ODATA}/TemplateVersions`, {
    method: 'POST',
    body: JSON.stringify({
      template_ID: t.ID,
      layoutJson: JSON.stringify({
        page: { format: 'A4', orientation: 'portrait', margin: { top: 30, right: 30, bottom: 30, left: 30 } },
        windows: []
      }),
      sampleDataJson: '{}'
    })
  });
  return t;
}

export async function saveVersion(
  id: string,
  layoutJson: string,
  sampleDataJson: string,
  sampleDatasets?: string
): Promise<void> {
  const body: Record<string, string> = { layoutJson, sampleDataJson };
  if (sampleDatasets !== undefined) body.sampleDatasets = sampleDatasets;
  await http(`${ODATA}/TemplateVersions(${id})`, {
    method: 'PATCH',
    body: JSON.stringify(body)
  });
}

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

export async function renameTemplate(templateId: string, name: string): Promise<void> {
  await http(`${ODATA}/Templates(${templateId})`, { method: 'PATCH', body: JSON.stringify({ name }) });
}

export async function duplicateTemplate(templateId: string): Promise<Template> {
  return http<Template>(`${ODATA}/duplicateTemplate`, {
    method: 'POST',
    body: JSON.stringify({ templateId })
  });
}

export async function deleteTemplate(templateId: string): Promise<void> {
  await http(`${ODATA}/Templates(${templateId})`, { method: 'DELETE' });
}

export async function validateData(
  templateId: string,
  data: unknown
): Promise<ValidationResult> {
  return http<ValidationResult>(`/api/v1/templates/${templateId}/validate`, {
    method: 'POST',
    body: JSON.stringify({ data })
  });
}

/**
 * Renders a preview PDF for any version (drafts included) and opens it in a new tab.
 * Returns what the renderer had to leave out (rows that did not fit, missing pictures).
 */
export async function previewPdf(versionId: string, data?: unknown, locale?: string): Promise<string[]> {
  const r = await http<{ contentBase64: string; fileName: string; warnings?: string[] }>(
    `/api/v1/template-versions/${versionId}/preview`,
    { method: 'POST', body: JSON.stringify({ ...(data ? { data } : {}), ...(locale ? { locale } : {}) }) }
  );
  const bytes = Uint8Array.from(atob(r.contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  if (!window.open(url, '_blank')) {
    // the browser blocked the new tab: download instead of doing nothing
    const a = document.createElement('a');
    a.href = url;
    a.download = r.fileName || 'preview.pdf';
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return r.warnings ?? [];
}


/* ── v4 additions ──────────────────────────────────────────────────── */
import type { AssetMeta, Block, VersionEvent } from './types';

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

export async function listEvents(versionId: string): Promise<VersionEvent[]> {
  const r = await http<{ value: VersionEvent[] }>(
    `${ODATA}/VersionEvents?$filter=templateVersion_ID eq ${versionId}&$orderby=createdAt desc`
  );
  return r.value;
}

/* ── template settings ──────────────────────────────────────────────── */

export async function updateTemplateSettings(
  id: string,
  patch: { fileNamePattern?: string | null; defaultLocale?: string | null }
): Promise<void> {
  await http(`${ODATA}/Templates(${id})`, { method: 'PATCH', body: JSON.stringify(patch) });
}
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
    const e = new Error(err.message || `Request failed (${res.status})`) as Error & { code?: string; messageDe?: string };
    e.code = err.code;
    e.messageDe = err.messageDe;
    throw e;
  }
  return body as EInvoiceParseResult;
}
