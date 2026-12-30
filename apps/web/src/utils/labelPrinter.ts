// Talks to the label print service running on the store PC (tools/label-printer).
// The browser calls it directly; the CMMS server is not involved.

export const LABEL_SERVICE_URL = "http://127.0.0.1:9123";
export const LABEL_HELP_URL = "/label-printer-help.html";
export const LABEL_MAX_QTY = 100;

const TOKEN_KEY = "cmms.labelPrintToken";
const PART_CODE = /^[A-Z0-9-]{1,40}$/;

export type LabelItem = { part_code: string; part_name?: string; qty: number };
export type LabelHealth = { ok: boolean; printer: string; online: boolean };

export class LabelServiceUnreachable extends Error {
  constructor() {
    super("Label printer service not running on this PC");
  }
}

export function labelToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}

export function setLabelToken(value: string) {
  try {
    if (value.trim()) localStorage.setItem(TOKEN_KEY, value.trim());
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* private mode */ }
}

/** Returns why a part code cannot go on a label, or "" if it can. */
export function labelCodeProblem(code: string) {
  return PART_CODE.test(code) ? "" : `${code} can't be printed: label codes may only use A-Z, 0-9 and "-" (max 40).`;
}

async function call(path: string, init: RequestInit = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${LABEL_SERVICE_URL}${path}`, { ...init, signal: controller.signal, cache: "no-store" });
  } catch {
    throw new LabelServiceUnreachable();
  } finally {
    window.clearTimeout(timer);
  }
}

export async function labelHealth(): Promise<LabelHealth> {
  const response = await call("/health");
  if (!response.ok) throw new LabelServiceUnreachable();
  return response.json();
}

/** Checks the service, then prints. Resolves with the number of labels printed. */
export async function printLabels(items: LabelItem[]): Promise<number> {
  await labelHealth();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = labelToken();
  if (token) headers["X-Print-Token"] = token;
  const body = items.length === 1 ? items[0] : { items };
  const response = await call("/print", { method: "POST", headers, body: JSON.stringify(body) }, 20000);
  const result = await response.json().catch(() => ({})) as { ok?: boolean; printed?: number; error?: string };
  if (!response.ok || !result.ok) {
    if (response.status === 401) throw new Error("The printer service needs a print token. Set it in Printer settings.");
    throw new Error(result.error || `Printer service error (${response.status}).`);
  }
  return result.printed ?? items.reduce((sum, item) => sum + item.qty, 0);
}
