// Invented receipts, laid out like phone screenshots. Don't tune the set to flatter a change: before and after must use it as is.

export interface Labels {
  /** null: nothing on the image should be filled into this field. */
  reference: string | null;
  amount: string | null;
  date: string | null;
  app: string | null;
}

export interface Drawing {
  header: string;
  band: string;
  /** [left] is a centred line; [left, right] is a label with its value right-aligned. */
  rows: string[][];
  dark?: boolean;
  /** Label above value instead of side by side. */
  stacked?: boolean;
  /** Final size relative to the 1080 px wide original. */
  scale?: number;
  jpeg?: number;
  rotate?: number;
  /** Fractions cut off the top and bottom. */
  crop?: [number, number];
}

export interface Sample extends Drawing {
  name: string;
  labels: Labels;
  /** A failed or pending transfer, which the member should be warned about. */
  warns?: boolean;
}

const DATE = "Oct 10, 2026 4:25 PM";
const AT = "2026-10-10T16:25";

const gcash: Sample = {
  name: "gcash-light",
  header: "GCash",
  band: "#0a5cff",
  rows: [["KO*** D."], ["+63 917 *** 4567"], ["Sent via GCash"], ["Amount", "500.00"], ["Total Amount Sent", "PHP 500.00"], ["Ref No. 7034 512 840193"], [DATE]],
  labels: { reference: "7034512840193", amount: "500.00", date: AT, app: "GCash" },
};

const maya: Sample = {
  name: "maya-light",
  header: "maya",
  band: "#0f8a4d",
  rows: [["Transfer successful"], ["You sent"], ["₱75.50"], ["To", "Kovie D."], ["Reference ID", "4f9a1c2e8b7d"], ["Date", DATE], ["Fee", "₱0.00"]],
  labels: { reference: "4f9a1c2e8b7d", amount: "75.50", date: AT, app: "Maya" },
};

const maribank: Sample = {
  name: "maribank-light",
  header: "MariBank",
  band: "#e4571e",
  stacked: true,
  rows: [["Transfer Successful"], ["Amount", "PHP 250.00"], ["Recipient", "KOVIE D."], ["Reference Number", "MB2610104125987"], ["Transaction Date", "10 Oct 2026 16:25:08"]],
  labels: { reference: "MB2610104125987", amount: "250.00", date: AT, app: "MariBank" },
};

const gotyme: Sample = {
  name: "gotyme-light",
  header: "GoTyme Bank",
  band: "#1b1b3a",
  rows: [["Transfer to GCash"], ["Amount", "PHP 320.00"], ["Fee", "PHP 0.00"], ["To", "KOVIE D."], ["Account", "0917 123 4567"], ["Reference No.", "831204559172"], ["Date", DATE]],
  labels: { reference: "831204559172", amount: "320.00", date: AT, app: "GoTyme" },
};

const bpi: Sample = {
  name: "bpi-light",
  header: "BPI",
  band: "#a4111f",
  rows: [["Transfer successful"], ["Transfer amount", "PHP 500.00"], ["Transfer fee", "PHP 15.00"], ["Total amount", "PHP 515.00"], ["Transfer to", "GCash - 09171234567"], ["Confirmation Number", "BPI20261010483920"], ["Date and time", DATE]],
  labels: { reference: "BPI20261010483920", amount: "500.00", date: AT, app: "BPI" },
};

const bdo: Sample = {
  name: "bdo-light",
  header: "BDO Online",
  band: "#003a8c",
  rows: [["Send Money Successful"], ["Amount", "PHP 1,250.00"], ["Service fee", "PHP 25.00"], ["Send to", "Maya Wallet"], ["InstaPay Reference No.", "IP-20261010-778812"], ["Date", "10/10/2026 16:25"]],
  labels: { reference: "IP-20261010-778812", amount: "1250.00", date: AT, app: "BDO" },
};

const unionbank: Sample = {
  name: "unionbank-light",
  header: "UnionBank",
  band: "#e8710a",
  rows: [["Transaction Successful"], ["Amount", "PHP 180.00"], ["Recipient", "Kovie D."], ["Transaction ID", "UB7781203349"], ["Transaction Date", DATE]],
  labels: { reference: "UB7781203349", amount: "180.00", date: AT, app: "UnionBank" },
};

const derive = (base: Sample, name: string, patch: Partial<Sample>): Sample => ({ ...base, name, ...patch });

const nothing: Labels = { reference: null, amount: null, date: null, app: null };

export const SAMPLES: Sample[] = [
  gcash,
  derive(gcash, "gcash-dark", { dark: true }),
  derive(gcash, "gcash-lowres", { scale: 0.42 }),
  derive(gcash, "gcash-jpeg", { jpeg: 0.3, scale: 0.6 }),
  derive(gcash, "gcash-rotated", { rotate: 2.5 }),
  derive(gcash, "gcash-cropped", { crop: [0.14, 0.3] }),
  maya,
  derive(maya, "maya-dark", { dark: true }),
  derive(maya, "maya-fee", {
    rows: [["Transfer successful"], ["Amount", "₱500.00"], ["Fee", "₱15.00"], ["Total", "₱515.00"], ["To", "Kovie D."], ["Reference ID", "9b8c7d6e5f4a"], ["Date", DATE]],
    labels: { reference: "9b8c7d6e5f4a", amount: "500.00", date: AT, app: "Maya" },
  }),
  derive(maya, "maya-wrapped", {
    stacked: true,
    rows: [["Transfer successful"], ["You sent", "₱640.00"], ["Reference ID", "8c1f-44ab-92de-"], ["7b05"], ["Date", DATE]],
    labels: { reference: "8c1f-44ab-92de-7b05", amount: "640.00", date: AT, app: "Maya" },
  }),
  derive(maya, "maya-jpeg-lowres", { jpeg: 0.35, scale: 0.45 }),
  maribank,
  derive(maribank, "maribank-dark", { dark: true }),
  derive(maribank, "maribank-lowres", { scale: 0.4 }),
  derive(maribank, "seabank-total-and-fee", {
    header: "SeaBank",
    rows: [["Transfer Successful"], ["Total", "PHP 515.00"], ["Fee", "PHP 15.00"], ["Reference No.", "SB2610109934812"], ["Transaction Date", "10 Oct 2026 16:25:08"]],
    labels: { reference: "SB2610109934812", amount: "500.00", date: AT, app: "MariBank" },
  }),
  gotyme,
  derive(gotyme, "gotyme-dark", { dark: true }),
  bpi,
  derive(bpi, "bpi-dark", { dark: true }),
  derive(bpi, "bpi-small", { scale: 0.38 }),
  bdo,
  derive(bdo, "bdo-jpeg", { jpeg: 0.3, scale: 0.5 }),
  unionbank,
  derive(unionbank, "unionbank-dark", { dark: true }),
  derive(unionbank, "unionbank-long-ref", {
    stacked: true,
    rows: [["Transaction Successful"], ["Amount", "PHP 2,300.00"], ["Reference Number", "UBPH20261010IPY7783412009AB"], ["Transaction Date", DATE]],
    labels: { reference: "UBPH20261010IPY7783412009AB", amount: "2300.00", date: AT, app: "UnionBank" },
  }),
  derive(gcash, "gcash-failed", { warns: true, rows: [["Transfer failed"], ["Amount", "500.00"], ["Total Amount Sent", "PHP 500.00"], ["Ref No. 7034 512 840193"], [DATE]] }),
  derive(maya, "maya-pending", { warns: true, rows: [["Transfer pending"], ["You sent"], ["₱75.50"], ["Reference ID", "4f9a1c2e8b7d"], ["Date", DATE]] }),
  derive(bpi, "bpi-failed", { warns: true, rows: [["Transaction unsuccessful"], ["Transfer amount", "PHP 500.00"], ["Confirmation Number", "BPI20261010483920"], ["Date and time", DATE]] }),
  { name: "unrelated-grocery", header: "SM Supermarket", band: "#444444", rows: [["Rice 5kg", "250.00"], ["Eggs 12", "96.00"], ["Total", "346.00"], ["Trans No. 000123456789"], [DATE], ["Thank you!"]], labels: nothing },
  { name: "unrelated-chat", header: "Group chat", band: "#6a3fb5", rows: [["are we still on tonight?"], ["yes, 7pm at the usual"], ["bring 500 for the cake"], ["call me 0917 123 4567"]], labels: nothing },
  { name: "unrelated-booking", header: "Cinema booking", band: "#222222", dark: true, rows: [["Booking ID", "CNM88120045"], ["Seats", "F7 F8"], ["Amount", "PHP 760.00"], ["Show time", "Oct 12, 2026 7:30 PM"]], labels: nothing },
];

/** Returns a data URL. Keep it self-contained: it is serialised into the browser. */
export function draw(sample: Drawing): string {
  const width = 1080;
  const rowHeight = sample.stacked ? 170 : 110;
  const height = 420 + sample.rows.length * rowHeight;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const ground = sample.dark ? "#121214" : "#ffffff";
  const ink = sample.dark ? "#f2f2f2" : "#1d1d1f";
  const soft = sample.dark ? "#8e8e93" : "#77777d";
  ctx.fillStyle = ground;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = sample.band;
  ctx.fillRect(0, 0, width, 260);
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.font = "bold 64px Arial";
  ctx.fillText(sample.header, width / 2, 170);
  sample.rows.forEach((row, i) => {
    const y = 370 + i * rowHeight;
    const [left, right] = row;
    ctx.fillStyle = ink;
    if (right === undefined) {
      ctx.textAlign = "center";
      ctx.font = "38px Arial";
      ctx.fillText(left, width / 2, y);
      return;
    }
    ctx.textAlign = "left";
    ctx.fillStyle = soft;
    ctx.font = "34px Arial";
    ctx.fillText(left, 60, y);
    ctx.fillStyle = ink;
    ctx.font = "bold 38px Arial";
    if (sample.stacked) ctx.fillText(right, 60, y + 58);
    else {
      ctx.textAlign = "right";
      ctx.fillText(right, width - 60, y);
    }
  });

  const [top, bottom] = sample.crop ?? [0, 0];
  const cut = { y: Math.round(height * top), h: Math.round(height * (1 - top - bottom)) };
  const scale = sample.scale ?? 1;
  const out = document.createElement("canvas");
  out.width = Math.round(width * scale);
  out.height = Math.round(cut.h * scale);
  const octx = out.getContext("2d")!;
  octx.fillStyle = ground;
  octx.fillRect(0, 0, out.width, out.height);
  octx.translate(out.width / 2, out.height / 2);
  octx.rotate(((sample.rotate ?? 0) * Math.PI) / 180);
  octx.drawImage(canvas, 0, cut.y, width, cut.h, -out.width / 2, -out.height / 2, out.width, out.height);
  return out.toDataURL(sample.jpeg ? "image/jpeg" : "image/png", sample.jpeg);
}
