import { formatLKR } from '../../utils';
import { MAIN_BRANCH, type InvoiceModel } from './BranchInvoice';

/**
 * Makes an A4 PDF of the bill on the phone or computer itself (no server, no extra packages).
 * The bill is drawn on a canvas with the device's own fonts (so Sinhala / Tamil names show),
 * saved as a JPEG and wrapped in a one-page PDF. Works in Chrome, Safari (iPhone/iPad), Edge, Firefox.
 */

const A4_W = 794; // CSS px at 96 dpi
const A4_H = 1123;
const SCALE = 2; // sharp enough to print
const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans Sinhala", "Iskoola Pota", "Noto Sans Tamil", sans-serif';
const money = (n: number) => formatLKR(n).replace(/^Rs\.\s?/, '');

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

function drawInvoice(ctx: CanvasRenderingContext2D, m: InvoiceModel, logo: HTMLImageElement | null) {
  const L = 48;
  const R = A4_W - 48;
  const font = (size: number, weight = 400, style = '') => {
    ctx.font = `${style} ${weight} ${size}px ${FONT}`.trim();
  };
  const text = (s: string, x: number, y: number, align: CanvasTextAlign = 'left', color = '#0f172a') => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  };
  const line = (x1: number, y1: number, x2: number, y2: number, color = '#cbd5e1', w = 1, dash: number[] = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  // Cuts a long text to fit a width
  const fit = (s: string, max: number) => {
    if (ctx.measureText(s).width <= max) return s;
    let out = s;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1);
    return `${out}…`;
  };
  // Splits a text into lines that fit a width
  const wrap = (s: string, max: number) => {
    const words = s.split(' ');
    const rows: string[] = [];
    let cur = '';
    words.forEach((w) => {
      const next = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(next).width > max && cur) {
        rows.push(cur);
        cur = w;
      } else cur = next;
    });
    if (cur) rows.push(cur);
    return rows;
  };

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_W, A4_H);
  ctx.textBaseline = 'alphabetic';

  // Header: logo left, the shop on top right, our company under it as the main branch
  let y = 48;
  if (logo) {
    const h = 96;
    const w = Math.min(200, (logo.width / logo.height) * h);
    ctx.drawImage(logo, L, y, w, h);
  }
  font(22, 800);
  text(fit((m.headOffice ? MAIN_BRANCH.name : m.shopName).toUpperCase(), 420), R, y + 22, 'right');
  font(12);
  let hy = y + 40;
  if (m.headOffice) {
    // Main shop bill: our own company is the shop, shown as Head Office
    font(12, 700);
    text('Head Office', R, hy, 'right');
    font(11);
    hy += 15;
  } else {
    if (m.shopAddress) {
      text(fit(m.shopAddress, 420), R, hy, 'right', '#334155');
      hy += 16;
    }
    if (m.shopPhone) {
      text(`Tel: ${m.shopPhone}`, R, hy, 'right', '#334155');
      hy += 16;
    }
    hy += 4;
    line(R - 320, hy, R, hy, '#cbd5e1', 1, [3, 3]);
    hy += 16;
    font(11, 700);
    text(`${MAIN_BRANCH.name} - Main Branch`, R, hy, 'right');
    font(11);
    hy += 15;
  }
  text(`BR No: ${MAIN_BRANCH.br}`, R, hy, 'right', '#334155');
  hy += 15;
  text(`Email: ${MAIN_BRANCH.email}`, R, hy, 'right', '#334155');
  hy += 15;
  font(11, 600);
  text(`Tel: ${MAIN_BRANCH.tel} • ${MAIN_BRANCH.address}`, R, hy, 'right', '#334155');
  y = Math.max(y + 110, hy + 14);
  line(L, y, R, y);

  // Billed to / invoice details
  y += 30;
  font(11, 700);
  text('BILLED TO:', L, y, 'left', '#64748b');
  font(13, 700);
  text(fit(m.customerName, 330), L, y + 18);
  font(12);
  let by = y + 36;
  if (m.customerPhone) {
    text(`Phone: ${m.customerPhone}`, L, by);
    by += 16;
  }
  if (m.customerNic) {
    text(`NIC: ${m.customerNic}`, L, by);
    by += 16;
  }
  font(22, 700);
  text('TAX INVOICE', R, y + 4, 'right');
  font(12, 700);
  text(`Invoice No: ${m.invoiceNo}`, R, y + 24, 'right', '#dc2626');
  text(`Date: ${m.date}`, R, y + 40, 'right');
  font(12);
  let ry = y + 56;
  if (m.time) {
    text(`Time: ${m.time}`, R, ry, 'right');
    ry += 16;
  }
  font(11);
  text(fit(`Mode: ${m.mode}`, 300), R, ry, 'right');
  y = Math.max(by, ry + 4) + 24;

  // Items table
  const cols = { no: L, desc: L + 36, serial: L + 300, qty: L + 470, unit: L + 590, total: R };
  font(12, 700);
  text('No', cols.no, y);
  text('Item Description', cols.desc, y);
  text('IMEI / Serial No', cols.serial, y);
  text('Qty', cols.qty, y, 'center');
  text('Unit Price', cols.unit, y, 'right');
  text('Total Amount', cols.total, y, 'right');
  y += 10;
  line(L, y, R, y, '#0f172a', 2);
  m.lines.forEach((l, i) => {
    y += 26;
    font(12);
    text(String(i + 1), cols.no, y);
    text(fit(l.description, 255), cols.desc, y);
    font(11);
    text(fit(l.serial, 150), cols.serial, y, 'left', '#334155');
    font(12);
    text('1', cols.qty, y, 'center');
    text(money(l.price), cols.unit, y, 'right');
    text(money(l.price), cols.total, y, 'right');
    y += 12;
    line(L, y, R, y, '#e2e8f0');
  });

  // Notes (left) and totals (right)
  y += 24;
  const top = y;
  if (m.notes.length) {
    font(11, 700);
    text('Special Note / Instructions:', L, y, 'left', '#64748b');
    font(12);
    const rows = m.notes.flatMap((n) => wrap(n, 240));
    const boxH = rows.length * 17 + 16;
    ctx.fillStyle = '#eff6ff';
    ctx.strokeStyle = '#bfdbfe';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(L, y + 8, 260, boxH);
    ctx.fill();
    ctx.stroke();
    rows.forEach((r, i) => text(r, L + 10, y + 28 + i * 17));
    y = Math.max(y, y + 8 + boxH);
  }

  const TL = R - 320;
  let ty = top;
  font(12, 700);
  text('Sub Total:', TL, ty);
  font(12);
  text(`Rs. ${money(m.subTotal)}`, R, ty, 'right');
  ty += 10;
  line(TL, ty, R, ty);
  if (m.discount > 0) {
    ty += 20;
    font(12, 700);
    text(m.discountLabel || 'Discount:', TL, ty, 'left', '#be123c');
    text(`- Rs. ${money(m.discount)}`, R, ty, 'right', '#be123c');
    ty += 8;
    line(TL, ty, R, ty);
  }
  ty += 24;
  font(14, 800);
  text('GRAND TOTAL:', TL, ty);
  text(`Rs. ${money(m.grandTotal)}`, R, ty, 'right');
  m.payments.forEach((p) => {
    ty += p.due ? 22 : 18;
    font(12, p.due ? 700 : 600);
    const color = p.due ? '#dc2626' : '#0f172a';
    // Long labels (e.g. "12 Months Installment (Fintrex Loan)") get a smaller font before being cut
    if (ctx.measureText(p.label).width > 230) font(10.5, p.due ? 700 : 600);
    text(fit(p.label, 236), TL, ty, 'left', color);
    text(`Rs. ${money(p.amount)}`, R, ty, 'right', color);
  });
  y = Math.max(y, ty) + 60;

  // Terms + signature
  font(11, 700);
  text('Warranty Terms & Conditions:', L, y);
  line(L, y + 3, L + ctx.measureText('Warranty Terms & Conditions:').width, y + 3, '#0f172a');
  font(11);
  ['1. Warranty is void without the original invoice.', '2. Physical damage, liquid damage, and display damages are not covered.', '3. Goods sold are not returnable or refundable.'].forEach(
    (s, i) => text(s, L, y + 18 + i * 15)
  );
  if (m.soldBy) {
    font(11);
    text(`Sold by: ${m.soldBy}`, R - 96, y + 10, 'center', '#475569');
  }
  line(R - 192, y + 46, R, y + 46, '#0f172a');
  font(12, 700);
  text('Authorized Signature', R - 96, y + 62, 'center');

  // Footer
  y += 110;
  font(13, 400, 'italic');
  text(`Thank you for doing business with ${m.headOffice ? 'Methmi Mobile' : m.shopName}!`, A4_W / 2, y, 'center', '#64748b');
  font(10);
  text(
    m.headOffice ? `${MAIN_BRANCH.name} • Head Office • ${MAIN_BRANCH.web}` : `${m.shopName} • Main branch: ${MAIN_BRANCH.name} • ${MAIN_BRANCH.web}`,
    A4_W / 2,
    y + 16,
    'center',
    '#94a3b8'
  );
}

/** One-page PDF holding one JPEG, sized to A4. */
export function jpegToPdf(jpeg: Uint8Array, imgW: number, imgH: number, pageW = 595.28, pageH = 841.89): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === 'string' ? enc.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };
  const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`;

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
  obj(4, `<< /Length ${enc.encode(content).length} >>\nstream\n${content}endstream`);
  offsets[5] = length;
  push(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push('\nendstream\nendobj\n');
  const xref = length;
  let table = `xref\n0 6\n0000000000 65535 f \n`;
  for (let i = 1; i <= 5; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(`${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}

export async function makeInvoicePdf(m: InvoiceModel, logoUrl: string): Promise<{ blob: Blob; image: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = A4_W * SCALE;
  canvas.height = A4_H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.scale(SCALE, SCALE);
  const logo = await loadImage(logoUrl);
  drawInvoice(ctx, m, logo);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const bin = atob(dataUrl.split(',')[1]);
  const jpeg = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
  return { blob: jpegToPdf(jpeg, canvas.width, canvas.height), image: dataUrl };
}

/** A file name with only letters, digits, spaces, dots, dashes and underscores. */
export const invoiceFileName = (m: InvoiceModel) =>
  `${m.invoiceNo} ${m.customerName}`.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim() + '.pdf';
