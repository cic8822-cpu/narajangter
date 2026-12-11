// P0 스파이크 ②: kordoc으로 표·이미지 차트·한글 서식이 든 최소 hwpx를 만들고 재읽기·구조검증까지 수행한다.
// 실행: node scripts/spike-kordoc.ts  → reports/spike/spike.hwpx (gitignored). 합성 데이터만 사용한다.
import { markdownToHwpx, parse, validateHwpx } from "kordoc";
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(appDir, "reports", "spike");
mkdirSync(outDir, { recursive: true });

function crc32(buf: Buffer): number {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]!) & 0xff;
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
function barChartPng(values: number[], w = 480, h = 240): Buffer {
  const px = Buffer.alloc(w * h * 4, 255);
  const set = (x: number, y: number, rgb: [number, number, number]) => {
    const i = (y * w + x) * 4; px[i] = rgb[0]; px[i + 1] = rgb[1]; px[i + 2] = rgb[2]; px[i + 3] = 255;
  };
  const max = Math.max(...values);
  const bw = Math.floor((w - 40) / values.length) - 12;
  values.forEach((v, idx) => {
    const bh = Math.round(((h - 30) * v) / max);
    const x0 = 30 + idx * (bw + 12);
    for (let y = h - 15 - bh; y < h - 15; y++) for (let x = x0; x < x0 + bw; x++) set(x, y, idx === 2 ? [244, 98, 58] : [14, 165, 160]);
  });
  for (let x = 20; x < w - 10; x++) set(x, h - 15, [30, 41, 59]);
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const FOOTER = "통계적 이상 패턴이며 위법 여부를 뜻하지 않는다 · 나라장터 등록 기준 · 시험 데이터";
const md = `# 입찰 패턴 검토 지표 스파이크 문서

## 1. 조사 개요

본 문서는 **합성 시험 데이터**로 만든 서식 점검용 문서이며 실제 계약 정보를 담지 않는다.
교복 계약 건수는 학년도별로 **18건에서 31건**으로 변했다(합성값).

## 2. 학년도별 계약 건수 (나라장터 등록 기준)

| 학년도 | 계약 건수 | 평균 낙찰률(%) | 비고 |
|---|---:|---:|---|
| 2023 | 18 | 87.4 | 시험값 |
| 2024 | 24 | 88.1 | 시험값 |
| 2025 | 31 | 89.6 | 시험값 |

![학년도별 계약 건수 차트](chart.png)

## 3. 남은 병목

표본이 5건 미만인 업체는 등급 산정에서 제외했으며, 이 제외 규모는 별도 표로 밝힌다.
`;

const warnings: string[] = [];
const chart = barChartPng([18, 24, 31]);
writeFileSync(join(outDir, "chart.png"), chart);
const hwpx = await markdownToHwpx(md, {
  gongmun: { preset: "보고서" },
  page: { size: "A4", footer: FOOTER },
  images: { "chart.png": chart },
  warnings,
});
const file = join(outDir, "spike.hwpx");
writeFileSync(file, Buffer.from(hwpx));
console.log("생성:", file, Buffer.from(hwpx).length, "바이트");
console.log("생성 경고:", warnings.length ? warnings : "없음");

const v = await validateHwpx(hwpx);
console.log("validateHwpx:", JSON.stringify(v));

const r = await parse(Buffer.from(hwpx).buffer.slice(0) as ArrayBuffer);
if (!r.success) { console.error("재읽기 실패", r); process.exit(1); }
const text = r.markdown;
const checks: Record<string, boolean> = {
  제목: text.includes("입찰 패턴 검토 지표 스파이크 문서"),
  굵은글씨본문: text.includes("합성 시험 데이터"),
  표머리: text.includes("학년도") && text.includes("평균 낙찰률"),
  표값: text.includes("89.6") && text.includes("31"),
  이미지블록: r.blocks.some((b: { type: string }) => b.type === "image"),
};
console.log("재읽기 점검:", checks);
console.log("재읽기 표 개수:", r.blocks.filter((b: { type: string }) => b.type === "table").length);
if (!Object.values(checks).every(Boolean)) process.exit(2);
