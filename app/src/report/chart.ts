import { deflateSync } from "node:zlib";

const DIGITS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"], "1": ["010", "110", "010", "010", "111"], "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"], "4": ["101", "101", "111", "001", "001"], "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"], "7": ["111", "001", "001", "001", "001"], "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"], ".": ["000", "000", "000", "000", "010"], "%": ["101", "001", "010", "100", "101"],
};

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** 막대 위에 값, 아래에 라벨(숫자·점·%만 가능)을 그리는 PNG 막대 차트. 글꼴 없이 3x5 숫자 도트 폰트만 쓴다. */
export function barChartPng(values: number[], labels: string[], opts: { w?: number; h?: number; highlight?: number } = {}): Buffer {
  const w = opts.w ?? 560, h = opts.h ?? 280;
  const px = Buffer.alloc(w * h * 4, 255);
  const set = (x: number, y: number, c: [number, number, number]): void => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
  };
  const text = (s: string, cx: number, top: number, scale = 3): void => {
    const width = s.length * 4 * scale - scale;
    let x = cx - Math.floor(width / 2);
    for (const ch of s) {
      const g = DIGITS[ch];
      if (g) g.forEach((row, ry) => [...row].forEach((v, rx) => { if (v === "1") for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) set(x + rx * scale + dx, top + ry * scale + dy, [30, 41, 59]); }));
      x += 4 * scale;
    }
  };
  const top = 40, bottom = h - 40;
  const max = Math.max(1, ...values);
  const slot = (w - 40) / values.length;
  const bw = Math.floor(slot * 0.6);
  values.forEach((v, i) => {
    const bh = Math.round(((bottom - top) * v) / max);
    const x0 = Math.floor(20 + i * slot + (slot - bw) / 2);
    const col: [number, number, number] = i === opts.highlight ? [244, 98, 58] : [14, 165, 160];
    for (let y = bottom - bh; y < bottom; y++) for (let x = x0; x < x0 + bw; x++) set(x, y, col);
    text(Number.isInteger(v) ? String(v) : v.toFixed(1), x0 + Math.floor(bw / 2), bottom - bh - 22);
    text(labels[i] ?? "", x0 + Math.floor(bw / 2), bottom + 10);
  });
  for (let x = 12; x < w - 12; x++) set(x, bottom, [30, 41, 59]);
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
