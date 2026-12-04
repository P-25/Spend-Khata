// A small PDF writer (A4, Helvetica, tables with page breaks) — no library, so the app stays light.
// Built-in PDF fonts can't draw ₹ or emoji, so ₹ is written as "Rs" and emoji are dropped.
import { amt, dateLabel, generatedLabel, grouped, KIND_LABEL, pct, summaryPairs, type Kind } from './formats';
import type { Group, Line, MonthReport } from './report';

type RGB = [number, number, number];
const INK: RGB = [0.11, 0.13, 0.16];
const MUTED: RGB = [0.42, 0.45, 0.5];
const LINE: RGB = [0.86, 0.88, 0.9];
const ZEBRA: RGB = [0.96, 0.97, 0.975];
const BRAND: RGB = [0.059, 0.463, 0.431]; // #0f766e
const BAR: RGB = [0.051, 0.58, 0.533]; // #0d9488

// Helvetica / Helvetica-Bold widths (1/1000 em) for ASCII 32..126, from the standard font metrics.
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584]; // prettier-ignore
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584]; // prettier-ignore

/** Text → WinAnsi bytes (as a latin-1 string). */
function win(s: string): string {
  let out = '';
  for (const ch of s.replace(/₹\s?/g, 'Rs ')) {
    const c = ch.codePointAt(0)!;
    if (c === 0x2013) out += '\x96';
    else if (c === 0x2014) out += '\x97';
    else if (c === 0x2026) out += '\x85';
    else if (c === 0x2018 || c === 0x2019) out += "'";
    else if (c === 0x201c || c === 0x201d) out += '"';
    else if (c === 0x2022) out += '\x95';
    else if (c === 0xfe0f || c === 0x200d || c > 0xffff) continue; // emoji
    else if (c < 32) out += ' ';
    else if (c <= 255) out += ch;
    else out += '?';
  }
  return out;
}

function width(s: string, size: number, bold: boolean): number {
  const t = bold ? W_BOLD : W_REG;
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    w += c >= 32 && c <= 126 ? t[c - 32] : c === 0x97 || c === 0x85 ? 1000 : c === 0xb7 ? 278 : 556;
  }
  return (w * size) / 1000;
}

/** Shorten (already WinAnsi) text with … so it fits. */
function fit(s: string, max: number, size: number, bold: boolean): string {
  if (width(s, size, bold) <= max) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (width(s.slice(0, mid) + '\x85', size, bold) <= max) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo).trimEnd() + '\x85';
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const n = (x: number) => (Math.round(x * 100) / 100).toString();
const rgb = (c: RGB) => c.map(n).join(' ');

interface TextOpts {
  size?: number;
  bold?: boolean;
  color?: RGB;
  align?: 'left' | 'right';
  max?: number;
}

class Pdf {
  readonly W = 595.28;
  readonly H = 841.89;
  readonly M = 40;
  readonly bottom = this.H - 52; // keep clear of the footer
  pages: string[][] = [];
  y = 0;
  private cur: string[] = [];

  newPage() {
    this.cur = [];
    this.pages.push(this.cur);
    this.y = this.M;
  }

  /** y is the text baseline, measured from the top of the page. */
  text(x: number, y: number, s: string, o: TextOpts = {}) {
    const size = o.size ?? 9;
    const bold = !!o.bold;
    let t = win(s);
    if (o.max) t = fit(t, o.max, size, bold);
    const tx = o.align === 'right' ? x - width(t, size, bold) : x;
    this.cur.push(`BT /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(o.color ?? INK)} rg ${n(tx)} ${n(this.H - y)} Td (${esc(t)}) Tj ET`);
  }

  rect(x: number, y: number, w: number, h: number, c: RGB) {
    this.cur.push(`${rgb(c)} rg ${n(x)} ${n(this.H - y - h)} ${n(w)} ${n(h)} re f`);
  }

  hline(x1: number, x2: number, y: number, c: RGB = LINE, w = 0.6) {
    this.cur.push(`${rgb(c)} RG ${n(w)} w ${n(x1)} ${n(this.H - y)} m ${n(x2)} ${n(this.H - y)} l S`);
  }

  /** Start a new page if fewer than `need` points are left. */
  room(need: number) {
    if (this.y + need > this.bottom) this.newPage();
  }

  bytes(footer: string): Uint8Array {
    const total = this.pages.length;
    this.pages.forEach((p, i) => {
      this.cur = p;
      this.hline(this.M, this.W - this.M, this.H - 34);
      this.text(this.M, this.H - 22, footer, { size: 7.5, color: MUTED });
      this.text(this.W - this.M, this.H - 22, `Page ${i + 1} of ${total}`, { size: 7.5, color: MUTED, align: 'right' });
    });

    const objs: string[] = [];
    objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    const kids: string[] = [];
    this.pages.forEach((p, i) => {
      const pageId = 5 + i * 2;
      const content = p.join('\n');
      objs[pageId] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(this.W)} ${n(this.H)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
      objs[pageId + 1] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
      kids.push(`${pageId} 0 R`);
    });
    objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${total} >>`;

    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets: number[] = [];
    for (let i = 1; i < objs.length; i++) {
      offsets[i] = out.length;
      out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
    }
    const xref = out.length;
    out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }
}

// ───────── tables ─────────

interface Col {
  title: string;
  w: number;
  right?: boolean;
  bar?: boolean; // draws a proportional bar instead of text (value 0..1)
}
interface Cell {
  text?: string;
  bar?: number;
  bold?: boolean;
  muted?: boolean;
}

const ROW = 15;

function table(doc: Pdf, cols: Col[], rows: Cell[][], opts: { totalRow?: Cell[] } = {}) {
  const x0 = doc.M;
  const head = () => {
    doc.room(ROW * 2);
    doc.rect(x0, doc.y, doc.W - 2 * x0, ROW + 2, BRAND);
    let x = x0;
    for (const c of cols) {
      if (!c.bar) doc.text(c.right ? x + c.w - 5 : x + 5, doc.y + 11, c.title, { size: 8, bold: true, color: [1, 1, 1], align: c.right ? 'right' : 'left', max: c.w - 8 });
      x += c.w;
    }
    doc.y += ROW + 2;
  };
  const line = (cells: Cell[], i: number, total = false) => {
    if (doc.y + ROW > doc.bottom) {
      doc.newPage();
      head();
    }
    if (total) doc.hline(x0, doc.W - x0, doc.y, INK, 0.8);
    else if (i % 2 === 1) doc.rect(x0, doc.y, doc.W - 2 * x0, ROW, ZEBRA);
    let x = x0;
    cols.forEach((c, j) => {
      const cell = cells[j] ?? {};
      if (c.bar && cell.bar != null) {
        doc.rect(x + 4, doc.y + 4, Math.max(1.5, (c.w - 8) * Math.min(1, cell.bar)), ROW - 8, BAR);
      } else if (cell.text) {
        doc.text(c.right ? x + c.w - 5 : x + 5, doc.y + 10.5, cell.text, {
          size: 8.5,
          bold: total || cell.bold,
          color: cell.muted ? MUTED : INK,
          align: c.right ? 'right' : 'left',
          max: c.w - 8,
        });
      }
      x += c.w;
    });
    doc.y += ROW;
  };
  head();
  rows.forEach((r, i) => line(r, i));
  if (opts.totalRow) line(opts.totalRow, 0, true);
  doc.y += 14;
}

function heading(doc: Pdf, s: string, sub?: string) {
  doc.room(70);
  doc.text(doc.M, doc.y + 12, s, { size: 13, bold: true });
  if (sub) doc.text(doc.W - doc.M, doc.y + 12, sub, { size: 9, color: MUTED, align: 'right' });
  doc.y += 22;
}

const money = (x: number) => `Rs ${amt(x)}`;

function groupTable(doc: Pdf, what: string, gs: Group[], r: MonthReport) {
  const top = Math.max(...gs.map((g) => g.share), 0.0001);
  table(
    doc,
    [
      { title: what, w: 170 },
      { title: 'Payments', w: 58, right: true },
      { title: 'Amount', w: 88, right: true },
      { title: 'Share', w: 50, right: true },
      { title: '', w: 149.28, bar: true },
    ],
    gs.map((g) => [{ text: g.name }, { text: String(g.payments) }, { text: money(g.total) }, { text: pct(g.share) }, { bar: g.share / top }]),
    { totalRow: [{ text: 'Total' }, { text: String(r.payments) }, { text: money(r.total) }, { text: '100%' }, {}] },
  );
}

function statementTable(doc: Pdf, lines: Line[], r: MonthReport) {
  table(
    doc,
    [
      { title: 'Date', w: 62 },
      { title: 'Paid to', w: 150 },
      { title: 'Category', w: 96 },
      { title: 'Account', w: 56 },
      { title: 'Amount', w: 72, right: true },
      { title: 'Counts', w: 79.28, right: true },
    ],
    lines.map((l) => [
      { text: dateLabel(l.date), muted: !l.spending },
      { text: l.payee + (l.note ? ` - ${l.note}` : ''), muted: !l.spending },
      { text: l.category + (l.reviewed ? '' : ' *'), muted: !l.spending },
      { text: l.account, muted: !l.spending },
      { text: money(l.amount), muted: !l.spending },
      { text: !l.spending ? 'not spending' : l.gotBack > 0 ? `${money(l.counts)} (back ${amt(l.gotBack)})` : money(l.counts), muted: !l.spending },
    ]),
    { totalRow: [{}, { text: 'Total spent' }, {}, {}, {}, { text: money(r.total) }] },
  );
}

// ───────── document ─────────

export function toPdf(r: MonthReport, kind: Kind): Uint8Array {
  const doc = new Pdf();
  doc.newPage();

  // Title block
  doc.text(doc.M, doc.y + 10, 'SPEND KHATA', { size: 8.5, bold: true, color: BRAND });
  doc.text(doc.W - doc.M, doc.y + 10, `Made ${generatedLabel(r.generated)}`, { size: 8, color: MUTED, align: 'right' });
  doc.y += 30;
  doc.text(doc.M, doc.y, r.title, { size: 22, bold: true });
  doc.y += 18;
  doc.text(doc.M, doc.y, `${KIND_LABEL[kind]} · 1-${r.days} ${r.title}`, { size: 10, color: MUTED });
  doc.y += 22;

  // Headline
  doc.rect(doc.M, doc.y, doc.W - 2 * doc.M, 54, [0.906, 0.965, 0.957]);
  doc.text(doc.M + 14, doc.y + 20, 'Total spent', { size: 9, color: MUTED });
  doc.text(doc.M + 14, doc.y + 42, money(r.total), { size: 20, bold: true, color: BRAND });
  doc.text(doc.W - doc.M - 14, doc.y + 20, `${r.payments} payments`, { size: 9, color: MUTED, align: 'right' });
  doc.text(doc.W - doc.M - 14, doc.y + 40, `${money(r.dailyAverage)} a day on average`, { size: 10, bold: true, align: 'right' });
  doc.y += 70;

  if (kind !== 'statement') {
    // Summary as two columns of label / value
    const pairs = summaryPairs(r).slice(2);
    const colW = (doc.W - 2 * doc.M) / 2;
    pairs.forEach(([k, v], i) => {
      const x = doc.M + (i % 2) * colW;
      if (i % 2 === 0 && i > 0) doc.y += 30;
      doc.text(x, doc.y, k, { size: 8, color: MUTED });
      doc.text(x, doc.y + 13, v, { size: 9.5, bold: true, max: colW - 12 });
    });
    doc.y += 44;
  }

  if (kind === 'full' || kind === 'category') {
    heading(doc, 'By category', 'which category took the most');
    groupTable(doc, 'Category', r.byCategory, r);
  }
  if (kind === 'full' || kind === 'payee') {
    heading(doc, 'By paid to', 'who got the most');
    groupTable(doc, 'Paid to', r.byPayee, r);
  }
  if (kind === 'full') {
    heading(doc, 'By day');
    const top = Math.max(...r.byDay.map((d) => d.total), 1);
    table(
      doc,
      [
        { title: 'Date', w: 110 },
        { title: 'Payments', w: 70, right: true },
        { title: 'Amount', w: 100, right: true },
        { title: '', w: 235.28, bar: true },
      ],
      r.byDay.map((d) => [{ text: dateLabel(d.date) }, { text: String(d.payments) }, { text: money(d.total) }, { bar: d.total / top }]),
    );
  }
  if (kind === 'category' || kind === 'payee') {
    for (const { group, lines } of grouped(r, kind)) {
      heading(doc, group.name, `${money(group.total)} · ${pct(group.share)} of the month`);
      table(
        doc,
        [
          { title: 'Date', w: 70 },
          { title: kind === 'category' ? 'Paid to' : 'Category', w: 210 },
          { title: 'Account', w: 80 },
          { title: 'Counts', w: 155.28, right: true },
        ],
        lines.map((l) => [
          { text: dateLabel(l.date) },
          { text: (kind === 'category' ? l.payee : l.category) + (l.note ? ` - ${l.note}` : '') },
          { text: l.account },
          { text: l.gotBack > 0 ? `${money(l.counts)} (got ${amt(l.gotBack)} back)` : money(l.counts) },
        ]),
        { totalRow: [{ text: 'Total' }, {}, {}, { text: money(group.total) }] },
      );
    }
  }
  if (kind === 'full' || kind === 'statement') {
    if (kind === 'full') doc.newPage();
    heading(doc, 'All payments', `${r.lines.length} lines`);
    statementTable(doc, r.lines, r);
    doc.room(30);
    doc.text(doc.M, doc.y, '* not reviewed yet (counted). Grey lines = your own money moved (ATM, savings, self transfer): listed, not counted.', {
      size: 7.5,
      color: MUTED,
      max: doc.W - 2 * doc.M,
    });
  }

  return doc.bytes(`Spend Khata · ${r.title} · ${KIND_LABEL[kind]}`);
}
