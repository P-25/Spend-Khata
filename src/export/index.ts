// Month exports (loaded only when you tap Export, so the app itself stays small).
import { isPhone, native } from '../native';
import { fileName, KIND_LABEL, toCsv, toMarkdown, type Kind } from './formats';
import { toPdf } from './pdf';
import { buildReport, type MonthReport } from './report';

export type Format = 'pdf' | 'md' | 'csv';
export { KIND_LABEL, type Kind };

const MIME: Record<Format, string> = { pdf: 'application/pdf', md: 'text/markdown', csv: 'text/csv' };

const reports = new Map<string, Promise<MonthReport>>();

/** Fetch the month once per export sheet (several formats in a row reuse it). */
export function prepare(month: string, fresh = false) {
  if (fresh || !reports.has(month)) {
    const p = buildReport(month);
    p.catch(() => reports.delete(month));
    reports.set(month, p);
  }
  return reports.get(month)!;
}

export interface Saved {
  name: string;
  /** Where to find it, e.g. "Downloads/Spend Khata/…", or null if only shareable. */
  where: string | null;
  share?: () => Promise<void>;
  open?: () => Promise<void>;
}

export async function exportMonth(month: string, kind: Kind, format: Format): Promise<Saved> {
  const r = await prepare(month);
  const name = fileName(r, kind, format);
  const bytes = format === 'pdf' ? toPdf(r, kind) : new TextEncoder().encode(format === 'csv' ? toCsv(r, kind) : toMarkdown(r, kind));

  if (!isPhone) {
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: MIME[format] }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return { name, where: 'your Downloads' };
  }

  const res = await native.saveFile({ name, mime: MIME[format], data: base64(bytes) });
  return {
    name,
    where: res.where,
    share: () => native.shareFile({ uri: res.uri, mime: MIME[format] }),
    open: () => native.openFile({ uri: res.uri, mime: MIME[format] }),
  };
}

function base64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
