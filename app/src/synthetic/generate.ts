import type { Bid } from "../analysis/types.ts";
import { mulberry32, sample, weightedSample } from "../analysis/rng.ts";

export interface SyntheticOptions {
  seed: number;
  regions?: number;
  sigunguPerRegion?: number;
  years?: number[];
  firmsPerRegion?: number;
  concentratedShare?: number;
  ringSigungu?: number;
  negotiatedShare?: number;
  skew?: number;
  homeBias?: number;
}

export const RING_FIRMS = ["ringA", "ringB", "ringC"] as const;

/** 합성 데이터(source=synthetic). 귀무(기본): 무작위 참여·낙찰. concentratedShare>0이면 소수 업체가 늘 함께 응찰·낙찰하는 집중 시장을 섞는다. ringSigungu=N이면 앞의 N개 시·도에서 시·군·구 하나씩 3개 업체가 교대 낙찰·근접 투찰·반복 동반 응찰하는 시장을 심는다. */
export function generateSynthetic(o: SyntheticOptions): Bid[] {
  const rnd = mulberry32(o.seed);
  const regions = o.regions ?? 20;
  const per = o.sigunguPerRegion ?? 4;
  const years = o.years ?? [2023, 2024, 2025];
  const nFirms = o.firmsPerRegion ?? 12;
  const conc = o.concentratedShare ?? 0;
  const out: Bid[] = [];
  let seq = 0;
  let sigIndex = 0;
  for (let r = 0; r < regions; r++) {
    const region = `시도${r + 1}`;
    const pool = Array.from({ length: nFirms }, (_, i) => `r${r + 1}f${i + 1}`);
    for (let s = 0; s < per; s++, sigIndex++) {
      const sigungu = `${region}-시군구${s + 1}`;
      const ring = s === 0 && r < (o.ringSigungu ?? 0);
      const incumbents = sample(pool, 3, rnd);
      const concentrated = !ring && rnd() < conc;
      const startIdx = out.length;
      for (const y of years) {
        const count = 10 + Math.floor(rnd() * 5);
        for (let c = 0; c < count; c++) {
          const month = 1 + Math.floor(rnd() * 12);
          const date = `${y}-${String(month).padStart(2, "0")}-${String(1 + Math.floor(rnd() * 27)).padStart(2, "0")}`;
          const amount = Math.round(2e7 + rnd() * 4e8);
          const agencyType = rnd() < 0.7 ? "학교" : "교육청";
          const negotiated = !ring && rnd() < (o.negotiatedShare ?? 0.15);
          const id = `S${String(++seq).padStart(6, "0")}`;
          const kw = ["교복", "동복", "하복", "체육복", "학생복"][Math.floor(rnd() * 5)]!;
          const base = { id, date, schoolYear: month >= 3 ? y : y - 1, agencyType, region, sigungu, amount, title: `${sigungu} ${agencyType === "학교" ? "학교" : "교육청"} ${kw} 구매`, agencyCode: "SYN", contractNo: id, version: 1 } as const;
          if (negotiated) {
            const w = pool[Math.floor(rnd() * pool.length)]!;
            out.push({ ...base, method: "수의계약", winnerId: w, bidders: [w] });
            continue;
          }
          let bidders: string[];
          let winner: string;
          let rate: number;
          const amounts: Record<string, number> = {};
          if (ring) {
            const others = sample(pool, 2 + Math.floor(rnd() * 2), rnd);
            bidders = [...RING_FIRMS, ...others];
            winner = RING_FIRMS[0];
            rate = 88 + (rnd() - 0.5) * 0.04;
            for (const b of bidders) amounts[b] = Math.round(amount * (RING_FIRMS.includes(b as (typeof RING_FIRMS)[number]) ? 0.88 + (rnd() - 0.5) * 0.0004 : 0.8 + rnd() * 0.15));
          } else {
            const m = 3 + Math.floor(rnd() * 5);
            bidders = o.homeBias
              ? weightedSample(pool, pool.map((_, i) => (i % per === s ? o.homeBias! : 1) * (o.skew ? 1 / Math.pow(i + 1, o.skew) : 1)), m, rnd)
              : o.skew ? weightedSample(pool, pool.map((_, i) => 1 / Math.pow(i + 1, o.skew!)), m, rnd) : sample(pool, m, rnd);
            if (concentrated) for (const f of incumbents) if (!bidders.includes(f)) bidders.push(f);
            const cands = concentrated ? incumbents : bidders;
            winner = cands[Math.floor(rnd() * cands.length)]!;
            rate = 84 + rnd() * 8;
            for (const b of bidders) amounts[b] = Math.round(amount * (0.8 + rnd() * 0.15));
          }
          out.push({ ...base, method: "일반경쟁", winnerId: winner, winnerRate: rate, bidders, bidAmounts: amounts });
        }
      }
      if (ring) {
        const ordered = out.slice(startIdx).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
        ordered.forEach((b, i) => { b.winnerId = RING_FIRMS[i % 3]!; });
      }
    }
  }
  return out;
}
