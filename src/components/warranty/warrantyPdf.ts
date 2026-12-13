import { MAIN_BRANCH } from '../branch/BranchInvoice';
import { jpegToPdf } from '../branch/invoicePdf';
import { SERVICE_WORKING_DAYS, stepLabel, type WarrantyClaim } from './warrantyModel';

/** Warranty claim receipt as an A4 PDF, drawn on the device like the sales invoice. */

const W = 794;
const H = 1123;
const SCALE = 2;
const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans Sinhala", "Iskoola Pota", "Noto Sans Tamil", sans-serif';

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

function draw(ctx: CanvasRenderingContext2D, c: WarrantyClaim, link: string, logo: HTMLImageElement | null) {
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
  text('WARRANTY CLAIM RECEIPT', L, y);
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
    ['Screen lock', lockText(c)],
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

export async function makeWarrantyPdf(c: WarrantyClaim, link: string, logoUrl: string): Promise<{ blob: Blob; image: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.scale(SCALE, SCALE);
  draw(ctx, c, link, await loadImage(logoUrl));
  const image = canvas.toDataURL('image/jpeg', 0.9);
  const bin = atob(image.split(',')[1]);
  const jpeg = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
  return { blob: jpegToPdf(jpeg, canvas.width, canvas.height), image };
}
