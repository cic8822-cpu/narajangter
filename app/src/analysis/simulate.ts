import { analyze } from "./engine.ts";
import { GRADES, type AnalysisConfig, type Bid, type Grade, isCompetitive } from "./types.ts";
import { mulberry32, shuffle } from "./rng.ts";
import { Curveball } from "./curveball.ts";
import { marketKeys } from "./market.ts";
import { DEFAULT_CONFIG } from "./types.ts";
import { quantile } from "./stats.ts";

export interface GradeBand { grade: Grade; actual: number; nullMean: number; lo: number; hi: number; withinNull: boolean }
export interface SimulationResult {
  runs: number;
  bands: GradeBand[];
  flagged: { actual: number; nullMean: number; hi: number; exceeds: boolean; pHat: number };
  reference: { actual: number; nullMean: number; hi: number; exceeds: boolean; pHat: number };
  indistinguishable: boolean;
  statement: string;
}

const FLAGGED: Grade[] = ["중점 검토 후보", "우선 검토"];

/**
 * 귀무 세계: 업체의 시·도별 응찰 빈도는 실제와 같게 유지한 채(가중 추출) 응찰 업체를 무작위로 다시 뽑고 무작위로 낙찰시킨다.
 * 응찰 수·낙찰률·투찰금액 분포는 유지한다. 응찰자가 없는 건은 그대로 둔다.
 */
export function nullWorld(bids: Bid[], rnd: () => number, blockYears = DEFAULT_CONFIG.marketBlockYears): Bid[] {
  const out = bids.map((b) => ({ ...b }));
  const { marketKey } = marketKeys(bids, blockYears);
  const byRegion = new Map<string, number[]>();
  bids.forEach((b, i) => { if (isCompetitive(b.method) && b.bidders.length > 0) byRegion.set(marketKey(b), [...(byRegion.get(marketKey(b)) ?? []), i]); });
  for (const idx of byRegion.values()) {
    const cb = new Curveball(idx.map((i) => bids[i]!.bidders), rnd);
    cb.trade(5 * idx.length);
    const lists = cb.lists();
    idx.forEach((i, k) => {
      const b = bids[i]!;
      const bidders = lists[k]!;
      const winner = bidders[Math.floor(rnd() * bidders.length)]!;
      let bidAmounts: Record<string, number> | undefined;
      if (b.bidAmounts) {
        const vals = shuffle(Object.values(b.bidAmounts), rnd);
        bidAmounts = Object.fromEntries(bidders.map((f, q) => [f, vals[q] ?? vals[0]!]));
      }
      out[i] = { ...b, bidders, winnerId: winner, bidAmounts };
    });
  }
  const winners = new Map<string, string[]>();
  for (const b of bids) if (!isCompetitive(b.method)) winners.set(b.region, [...(winners.get(b.region) ?? []), b.winnerId]);
  bids.forEach((b, i) => {
    if (isCompetitive(b.method)) return;
    const pool = winners.get(b.region)!;
    const w = pool[Math.floor(rnd() * pool.length)]!;
    out[i] = { ...b, winnerId: w, bidders: [w] };
  });
  return out;
}

const emptySamples = (): Record<Grade, number[]> => Object.fromEntries(GRADES.map((g) => [g, [] as number[]])) as Record<Grade, number[]>;
const addSample = (s: Record<Grade, number[]>, c: Record<Grade, number>): void => { for (const g of GRADES) s[g].push(c[g]); };

/** 상한은 각 검정 97.5% 분위수(두 검정 합쳐 약 5%, Bonferroni). p̂ = (1 + #{귀무 ≥ 실제}) / (1 + 횟수). */
function summarize(actual: Record<Grade, number>, samples: Record<Grade, number[]>, runs: number): SimulationResult {
  const bands: GradeBand[] = GRADES.map((g) => {
    const s = samples[g].slice().sort((a, b) => a - b);
    const lo = quantile(s, 0.025), hi = quantile(s, 0.975);
    return { grade: g, actual: actual[g], nullMean: s.reduce((x, y) => x + y, 0) / s.length, lo, hi, withinNull: actual[g] >= lo && actual[g] <= hi };
  });
  const test = (series: number[], act: number): { actual: number; nullMean: number; hi: number; exceeds: boolean; pHat: number } => {
    const sorted = series.slice().sort((a, b) => a - b);
    const hi = quantile(sorted, 0.975);
    return { actual: act, nullMean: series.reduce((x, y) => x + y, 0) / series.length, hi, exceeds: act > hi, pHat: (1 + series.filter((v) => v >= act).length) / (1 + series.length) };
  };
  const cand = samples["중점 검토 후보"].map((_, i) => FLAGGED.reduce((t, g) => t + samples[g][i]!, 0));
  const flagged = test(cand, FLAGGED.reduce((t, g) => t + actual[g], 0));
  const reference = test(samples["참고"], actual["참고"]);
  const f = (x: number): string => x.toFixed(1);
  const parts = [
    flagged.exceeds
      ? `추가 검토 후보(중점·우선) ${flagged.actual}곳이 무작위 세계의 97.5% 상한 ${f(flagged.hi)}곳을 넘는다(p̂=${flagged.pHat.toFixed(3)})`
      : `추가 검토 후보(중점·우선) ${flagged.actual}곳은 무작위 세계의 97.5% 상한 ${f(flagged.hi)}곳 이하다(p̂=${flagged.pHat.toFixed(3)})`,
    reference.exceeds
      ? `참고 등급 ${reference.actual}곳이 상한 ${f(reference.hi)}곳을 넘는다(p̂=${reference.pHat.toFixed(3)})`
      : `참고 등급 ${reference.actual}곳은 상한 ${f(reference.hi)}곳 이하다(p̂=${reference.pHat.toFixed(3)})`,
  ];
  const indistinguishable = !flagged.exceeds && !reference.exceeds;
  const statement = `${parts.join(". ")}. ${indistinguishable ? "두 검정 모두 귀무와 구별되지 않는다." : "무작위만으로는 설명되지 않는 구조가 있다는 뜻일 뿐 담합 판정이 아님(지역 쏠림·제도 구조 가능)."}`;
  return { runs, bands, flagged, reference, indistinguishable, statement };
}

export function simulateNull(bids: Bid[], cfg: Partial<AnalysisConfig>, runs: number, seed = 1): SimulationResult {
  const actual = analyze(bids, cfg).gradeCounts;
  const rnd = mulberry32(seed);
  const samples = emptySamples();
  for (let i = 0; i < runs; i++) addSample(samples, analyze(nullWorld(bids, rnd, cfg.marketBlockYears ?? DEFAULT_CONFIG.marketBlockYears), cfg).gradeCounts);
  return summarize(actual, samples, runs);
}

/** 이벤트 루프를 양보하며 실행하는 시뮬레이션(서버용). actual은 같은 설정으로 계산한다. */
export async function simulateNullAsync(bids: Bid[], cfg: Partial<AnalysisConfig>, runs: number, seed = 1, onProgress?: (done: number) => void): Promise<SimulationResult> {
  const actual = analyze(bids, cfg).gradeCounts;
  const rnd = mulberry32(seed);
  const samples = emptySamples();
  for (let i = 0; i < runs; i++) {
    addSample(samples, analyze(nullWorld(bids, rnd, cfg.marketBlockYears ?? DEFAULT_CONFIG.marketBlockYears), cfg).gradeCounts);
    onProgress?.(i + 1);
    await new Promise((r) => setImmediate(r));
  }
  return summarize(actual, samples, runs);
}
