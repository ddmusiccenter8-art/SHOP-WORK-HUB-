import { MAIN_BRANCH } from '../branch/BranchInvoice';
import { jpegToPdf } from '../branch/invoicePdf';
import { SERVICE_WORKING_DAYS, stepLabel, type WarrantyClaim } from './warrantyModel';

/** Warranty claim receipt as an A4 PDF, drawn on the device like the sales invoice. */

const W = 794;
const H = 1123;
const SCALE = 2;
const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans Sinhala", "Iskoola Pota", "Noto Sans Tamil", sans-serif';

export type ReceiptCopy = 'customer' | 'service';
export type ReceiptSize = 'a4' | 'pos';
export interface ReceiptOptions {
  copy: ReceiptCopy;
  size: ReceiptSize;
}

const lockName = (c: Pick<WarrantyClaim, 'lockType'>) => (c.lockType === 'pin' ? 'PIN' : c.lockType === 'password' ? 'Password' : 'Pattern');

/** The screen pattern drawn as 3 x 3 dots with numbered lines (for the service center copy). */
function drawPattern(ctx: CanvasRenderingContext2D, code: string, x: number, y: number, size: number) {
  const seq = code.split('-').map(Number).filter((n) => n >= 1 && n <= 9);
  const gap = size / 3;
  const pos = (n: number) => ({ x: x + ((n - 1) % 3) * gap + gap / 2, y: y + Math.floor((n - 1) / 3) * gap + gap / 2 });
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  seq.forEach((n, i) => {
    const p = pos(n);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.stroke();
  for (let n = 1; n <= 9; n++) {
    const p = pos(n);
    const order = seq.indexOf(n);
    ctx.fillStyle = order === 0 ? '#16a34a' : order > 0 ? '#0f172a' : '#cbd5e1';
    ctx.beginPath();
    ctx.arc(p.x, p.y, order >= 0 ? gap * 0.18 : gap * 0.1, 0, Math.PI * 2);
    ctx.fill();
    if (order >= 0) {
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.round(gap * 0.2)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(String(order + 1), p.x, p.y + gap * 0.07);
    }
  }
}

export const lockText = (c: Pick<WarrantyClaim, 'lockType'>) =>
  c.lockType === 'none' ? 'No screen lock' : `${c.lockType === 'pin' ? 'PIN' : c.lockType === 'password' ? 'Password' : 'Pattern'} given (kept in the system)`;

export const WARRANTY_TERMS = [
  'Warranty covers manufacturing faults only.',
  'Physical damage, liquid damage, broken or cracked display, and damage from misuse are not covered.',
  `Service is completed within ${SERVICE_WORKING_DAYS} government working days.`,
  'Bring this receipt to collect the phone.',
  'Please back up your data. The service center may reset the phone.',
];

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

function draw(ctx: CanvasRenderingContext2D, c: WarrantyClaim, link: string, logo: HTMLImageElement | null, copy: ReceiptCopy) {
  const L = 48;
  const R = W - 48;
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
  const fit = (s: string, max: number) => {
    if (ctx.measureText(s).width <= max) return s;
    let out = s;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1);
    return `${out}…`;
  };
  const wrap = (s: string, max: number) => {
    const rows: string[] = [];
    s.split('\n').forEach((para) => {
      let cur = '';
      para.split(' ').forEach((w) => {
        const next = cur ? `${cur} ${w}` : w;
        if (ctx.measureText(next).width > max && cur) {
          rows.push(cur);
          cur = w;
        } else cur = next;
      });
      rows.push(cur);
    });
    return rows;
  };

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);

  // Header: same as the sales invoice
  let y = 44;
  if (logo) {
    const h = 90;
    ctx.drawImage(logo, L, y, Math.min(190, (logo.width / logo.height) * h), h);
  }
  font(22, 800);
  text(fit(c.shopName.toUpperCase(), 420), R, y + 22, 'right');
  font(12);
  let hy = y + 40;
  if (c.shopAddress) {
    text(fit(c.shopAddress, 420), R, hy, 'right', '#334155');
    hy += 16;
  }
  if (c.shopPhone) {
    text(`Tel: ${c.shopPhone}`, R, hy, 'right', '#334155');
    hy += 16;
  }
  hy += 4;
  line(R - 320, hy, R, hy, '#cbd5e1', 1, [3, 3]);
  hy += 16;
  font(11, 700);
  text(`${MAIN_BRANCH.name} - Main Branch`, R, hy, 'right');
  font(11);
  hy += 15;
  text(`BR No: ${MAIN_BRANCH.br} • Tel: ${MAIN_BRANCH.tel}`, R, hy, 'right', '#334155');
  hy += 15;
  text(MAIN_BRANCH.address, R, hy, 'right', '#334155');
  y = Math.max(y + 104, hy + 12);
  line(L, y, R, y);

  // Title
  y += 34;
  font(22, 700);
  text(copy === 'service' ? 'WARRANTY CLAIM - SERVICE COPY' : 'WARRANTY CLAIM RECEIPT', L, y);
  font(12, 700);
  text(`Claim No: ${c.claimNo}`, R, y - 12, 'right', '#dc2626');
  font(12);
  const received = new Date(c.createdAt);
  text(`Received: ${received.toLocaleDateString('en-CA')} ${received.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`, R, y + 4, 'right');
  font(12, 700);
  text(`Expected by: ${c.expectedBy} (${SERVICE_WORKING_DAYS} working days)`, R, y + 20, 'right');
  y += 40;

  // Two columns of details
  const box = (title: string, rows: Array<[string, string]>, x: number, top: number, w: number) => {
    font(11, 700);
    text(title.toUpperCase(), x, top, 'left', '#64748b');
    let ry = top + 8;
    rows.forEach(([k, v]) => {
      ry += 18;
      font(12);
      text(k, x, ry, 'left', '#475569');
      font(12, 600);
      text(fit(v || '-', w - 120), x + 118, ry);
    });
    return ry;
  };
  const colW = (R - L - 24) / 2;
  const leftEnd = box(
    'Customer',
    [
      ['Name', c.customerName],
      ['Phone', c.customerPhone],
      ['WhatsApp', c.whatsapp || c.customerPhone],
      ['NIC', c.customerNic],
    ],
    L,
    y,
    colW
  );
  const rightEnd = box(
    'Sale and warranty',
    [
      ['Invoice No', c.invoiceNo],
      ['SP number', c.spNumber],
      ['Sold by', c.scheme ? `${c.soldAt} • ${c.scheme}` : c.soldAt],
      ['Sale date', c.saleDate],
      ['Warranty', c.warrantyMonths > 0 ? `${c.warrantyMonths} months • until ${c.warrantyUntil}` : 'No warranty'],
    ],
    L + colW + 24,
    y,
    colW
  );
  y = Math.max(leftEnd, rightEnd) + 14;
  // Warranty status band
  ctx.fillStyle = c.inWarranty ? '#ecfdf5' : '#fef2f2';
  ctx.fillRect(L, y, R - L, 30);
  font(13, 700);
  text(
    c.inWarranty ? 'IN WARRANTY' : 'OUT OF WARRANTY - repair may be charged',
    L + 12,
    y + 20,
    'left',
    c.inWarranty ? '#047857' : '#b91c1c'
  );
  y += 54;

  // Device
  font(11, 700);
  text('PHONE', L, y, 'left', '#64748b');
  line(L, y + 8, R, y + 8, '#0f172a', 2);
  const devRows: Array<[string, string]> = [
    ['Model', [c.model, c.storage].filter(Boolean).join(' - ')],
    ['IMEI', c.imei],
    ['Screen lock', copy === 'service' && c.lockType !== 'none' ? `${lockName(c)} - see the confidential box below` : lockText(c)],
    ['Received with', c.receivedWith],
  ];
  y += 8;
  devRows.forEach(([k, v]) => {
    y += 22;
    font(12);
    text(k, L, y, 'left', '#475569');
    font(12, 600);
    text(fit(v || '-', R - L - 140), L + 140, y);
  });
  y += 26;
  font(12, 700);
  text('Problem reported:', L, y);
  font(12);
  const issueRows = wrap(c.issue || '-', R - L - 20).slice(0, 6);
  const ih = issueRows.length * 17 + 16;
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.rect(L, y + 8, R - L, ih);
  ctx.fill();
  ctx.stroke();
  issueRows.forEach((r, i) => text(r, L + 10, y + 28 + i * 17));
  y += ih + 30;

  // Service center copy: the screen lock, in a box marked confidential
  if (copy === 'service' && c.lockType !== 'none') {
    const boxH = c.lockType === 'pattern' ? 150 : 64;
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(L, y - 8, R - L, boxH);
    ctx.setLineDash([]);
    font(12, 800);
    text(`CONFIDENTIAL - SCREEN ${lockName(c).toUpperCase()} (for the service center only, do not share)`, L + 12, y + 12, 'left', '#dc2626');
    if (c.lockType === 'pattern') {
      drawPattern(ctx, c.lockCode, L + 14, y + 20, 116);
      font(12);
      text(`Order: ${c.lockCode}  (dots 1-9, left to right, top to bottom; green = start)`, L + 150, y + 80, 'left', '#334155');
    } else {
      font(20, 800);
      text(c.lockCode, L + 12, y + 44, 'left', '#0f172a');
    }
    y += boxH + 22;
  }

  // Terms
  font(12, 700);
  text('Warranty note', L, y);
  font(11);
  WARRANTY_TERMS.forEach((s, i) => text(`${i + 1}. ${s}`, L, y + 18 + i * 16));
  y += 18 + WARRANTY_TERMS.length * 16 + 14;

  // Tracking
  ctx.fillStyle = '#eff6ff';
  ctx.fillRect(L, y, R - L, 46);
  font(12, 700);
  text('Track your repair online:', L + 12, y + 19, 'left', '#1d4ed8');
  font(11);
  text(fit(link, R - L - 24), L + 12, y + 36, 'left', '#1e3a8a');
  y += 70;

  // Current step + signatures
  font(11);
  text(`Status now: ${stepLabel(c.status)}`, L, y, 'left', '#475569');
  y += 54;
  line(L, y, L + 200, y, '#0f172a');
  line(R - 200, y, R, y, '#0f172a');
  font(12, 700);
  text('Customer signature', L + 100, y + 16, 'center');
  text('Received by', R - 100, y + 16, 'center');

  font(13, 400, 'italic');
  text(`Thank you for choosing ${c.shopName}!`, W / 2, H - 56, 'center', '#64748b');
  font(10);
  text(`${c.shopName} • Main branch: ${MAIN_BRANCH.name} • ${MAIN_BRANCH.web}`, W / 2, H - 40, 'center', '#94a3b8');
}

/** 80 mm POS slip: 576 dots wide (72 mm printable at 203 dpi). Returns the height used. */
const POS_W = 576;
function drawPos(ctx: CanvasRenderingContext2D, c: WarrantyClaim, link: string, logo: HTMLImageElement | null, copy: ReceiptCopy): number {
  const L = 12;
  const R = POS_W - 12;
  const mid = POS_W / 2;
  let y = 10;
  const font = (size: number, weight = 400) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
  };
  const text = (s: string, x: number, yy: number, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = '#000';
    ctx.textAlign = align;
    ctx.fillText(s, x, yy);
  };
  const wrap = (s: string, max: number) => {
    const rows: string[] = [];
    let cur = '';
    s.split(' ').forEach((w) => {
      const next = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(next).width > max && cur) {
        rows.push(cur);
        cur = w;
      } else cur = next;
    });
    if (cur) rows.push(cur);
    return rows;
  };
  const rule = (dash = true) => {
    y += 10;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.setLineDash(dash ? [6, 4] : []);
    ctx.beginPath();
    ctx.moveTo(L, y);
    ctx.lineTo(R, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 8;
  };
  const row = (k: string, v: string) => {
    font(22);
    const lines = wrap(v || '-', R - L - 170);
    text(k, L, y + 22);
    font(22, 700);
    lines.forEach((ln, i) => text(ln, L + 170, y + 22 + i * 26));
    y += 26 * Math.max(1, lines.length) + 2;
  };
  const para = (s: string, size = 20, weight = 400) => {
    font(size, weight);
    wrap(s, R - L).forEach((ln) => {
      text(ln, L, y + size);
      y += size + 6;
    });
  };

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, POS_W, 4000);
  if (logo) {
    const h = 110;
    const w = Math.min(260, (logo.width / logo.height) * h);
    ctx.drawImage(logo, mid - w / 2, y, w, h);
    y += h + 6;
  }
  font(30, 800);
  text(c.shopName.toUpperCase(), mid, y + 30, 'center');
  y += 38;
  font(20);
  if (c.shopAddress) {
    text(c.shopAddress, mid, y + 20, 'center');
    y += 26;
  }
  if (c.shopPhone) {
    text(`Tel: ${c.shopPhone}`, mid, y + 20, 'center');
    y += 26;
  }
  font(19, 700);
  text(`${MAIN_BRANCH.name} - Main Branch`, mid, y + 20, 'center');
  y += 26;
  rule(false);
  font(28, 800);
  text(copy === 'service' ? 'SERVICE COPY' : 'WARRANTY CLAIM', mid, y + 28, 'center');
  y += 36;
  font(24, 700);
  text(c.claimNo, mid, y + 24, 'center');
  y += 32;
  const received = new Date(c.createdAt);
  font(20);
  text(`${received.toLocaleDateString('en-CA')} ${received.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`, mid, y + 20, 'center');
  y += 28;
  rule();
  row('Customer', c.customerName);
  row('Phone', c.whatsapp && c.whatsapp !== c.customerPhone ? `${c.customerPhone} / WA ${c.whatsapp}` : c.customerPhone);
  if (c.customerNic) row('NIC', c.customerNic);
  rule();
  row('Model', [c.model, c.storage].filter(Boolean).join(' - '));
  row('IMEI', c.imei);
  if (c.invoiceNo) row('Invoice', c.invoiceNo);
  if (c.spNumber) row('SP No', c.spNumber);
  row('Sold', [c.soldAt, c.scheme, c.saleDate].filter(Boolean).join(' • '));
  row('Warranty', c.warrantyMonths > 0 ? `${c.warrantyMonths}m until ${c.warrantyUntil}` : 'No warranty');
  font(24, 800);
  text(c.inWarranty ? '*** IN WARRANTY ***' : '*** OUT OF WARRANTY ***', mid, y + 26, 'center');
  y += 34;
  if (c.receivedWith) row('With', c.receivedWith);
  rule();
  para('Problem:', 22, 700);
  para(c.issue || '-', 22);

  if (copy === 'service' && c.lockType !== 'none') {
    rule(false);
    para(`CONFIDENTIAL - SCREEN ${lockName(c).toUpperCase()}`, 22, 800);
    if (c.lockType === 'pattern') {
      drawPattern(ctx, c.lockCode, mid - 90, y + 4, 180);
      y += 190;
      para(`Order: ${c.lockCode}`, 20, 700);
    } else {
      font(34, 800);
      text(c.lockCode, mid, y + 36, 'center');
      y += 46;
    }
    para('For the service center only. Do not share.', 18);
  } else {
    row('Screen lock', c.lockType === 'none' ? 'No lock' : `${lockName(c)} given`);
  }
  rule();
  font(22, 700);
  text(`Expected by: ${c.expectedBy}`, L, y + 22);
  y += 30;
  WARRANTY_TERMS.forEach((s, i) => para(`${i + 1}. ${s}`, 18));
  if (copy === 'customer') {
    rule();
    para('Track your repair:', 20, 700);
    para(link, 18);
  }
  y += 50;
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(L, y);
  ctx.lineTo(mid - 20, y);
  ctx.moveTo(mid + 20, y);
  ctx.lineTo(R, y);
  ctx.stroke();
  font(18);
  text('Customer', (L + mid - 20) / 2, y + 22, 'center');
  text('Received by', (mid + 20 + R) / 2, y + 22, 'center');
  y += 40;
  font(18);
  text(`Thank you - ${c.shopName}`, mid, y + 18, 'center');
  return y + 40;
}

export async function makeWarrantyPdf(
  c: WarrantyClaim,
  link: string,
  logoUrl: string,
  opts: ReceiptOptions = { copy: 'customer', size: 'a4' }
): Promise<{ blob: Blob; image: string }> {
  const logo = await loadImage(logoUrl);
  const canvas = document.createElement('canvas');
  if (opts.size === 'pos') {
    // Draw once on a tall sheet to measure, then copy the used part
    const tall = document.createElement('canvas');
    tall.width = POS_W;
    tall.height = 4000;
    const tctx = tall.getContext('2d');
    if (!tctx) throw new Error('Canvas is not available');
    const used = Math.ceil(drawPos(tctx, c, link, logo, opts.copy));
    canvas.width = POS_W;
    canvas.height = used;
    canvas.getContext('2d')?.drawImage(tall, 0, 0);
  } else {
    canvas.width = W * SCALE;
    canvas.height = H * SCALE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available');
    ctx.scale(SCALE, SCALE);
    draw(ctx, c, link, logo, opts.copy);
  }
  const image = canvas.toDataURL('image/jpeg', 0.92);
  const bin = atob(image.split(',')[1]);
  const jpeg = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
  // POS: 80 mm wide page (226.77 pt), as tall as the slip
  const blob =
    opts.size === 'pos'
      ? jpegToPdf(jpeg, canvas.width, canvas.height, 226.77, (226.77 * canvas.height) / canvas.width)
      : jpegToPdf(jpeg, canvas.width, canvas.height);
  return { blob, image };
}
