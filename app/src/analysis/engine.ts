import {
  type AnalysisConfig, type AnalysisResult, type Bid, type CaseRate, type FirmResult, type Grade, type IndicatorId,
  type IndicatorResult, DEFAULT_CONFIG, GRADES, GROUPS, GROUP_OF, INDICATORS, isCompetitive,
} from "./types.ts";
import { benjaminiHochberg, binomTail, mean, quantile, sd } from "./stats.ts";
import { hashString, mulberry32, shuffle } from "./rng.ts";
import { Curveball } from "./curveball.ts";
import { marketKeys } from "./market.ts";

interface Acc { n: number; k: number; p?: number; q?: number; direct?: IndicatorResult }
type FirmAcc = Record<IndicatorId, Acc>;

const amountBand = (a: number): string => (a < 5e7 ? "~5천만" : a < 1e8 ? "5천만~1억" : a < 3e8 ? "1억~3억" : "3억~");
const cohortKey = (b: Bid): string => `${b.method}|${b.agencyType}|${amountBand(b.amount)}`;

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const l = m.get(k);
    if (l) l.push(it); else m.set(k, [it]);
  }
  return m;
}

/** 정렬된 값에서 각 원소의 3번째로 가까운 이웃까지의 거리(원래 인덱스 순서로 반환). */
export function thirdNeighborDistance(values: number[]): number[] {
  const idx = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(values.length).fill(0);
  for (let s = 0; s < idx.length; s++) {
    const ds: number[] = [];
    for (let t = Math.max(0, s - 3); t <= Math.min(idx.length - 1, s + 3); t++) if (t !== s) ds.push(Math.abs(idx[t]![0] - idx[s]![0]));
    ds.sort((a, b) => a - b);
    out[idx[s]![1]] = ds[2] ?? Infinity;
  }
  return out;
}

export function analyze(bidsIn: Bid[], cfgIn: Partial<AnalysisConfig> = {}): AnalysisResult {
  const cfg: AnalysisConfig = { ...DEFAULT_CONFIG, ...cfgIn };
  const bids = bidsIn.filter((b) => !b.cancelled);
  const notes: string[] = [];
  const smallCohortIds = new Set<string>();
  const structuralIds = new Set<string>();
  const firms = new Map<string, FirmAcc>();
  const caseRates = Object.fromEntries(INDICATORS.map((i) => [i, { evaluated: 0, fired: 0, rate: 0 }])) as Record<IndicatorId, CaseRate>;
  const cohortThresholds: AnalysisResult["cohortThresholds"] = [];
  const nullP0: Record<IndicatorId, number> = { I1: cfg.alpha, I2: cfg.alpha, I3: cfg.alpha, I4: cfg.alpha, I5: cfg.alpha, I6: cfg.alpha };

  const acc = (f: string, id: IndicatorId): Acc => {
    let a = firms.get(f);
    if (!a) {
      a = Object.fromEntries(INDICATORS.map((i) => [i, { n: 0, k: 0 }])) as FirmAcc;
      firms.set(f, a);
    }
    return a[id];
  };
  const record = (id: IndicatorId, evaluated: number, fired: number): void => {
    caseRates[id].evaluated += evaluated;
    caseRates[id].fired += fired;
  };

  if (bids.length === 0) return finish();
  const { marketKey, regionKey } = marketKeys(bids, cfg.marketBlockYears);

  const isStructural = (list: Bid[]): boolean => {
    const people = new Set<string>();
    for (const b of list) { people.add(b.winnerId); b.bidders.forEach((x) => people.add(x)); }
    return list.length < cfg.minMarketCases || people.size <= cfg.maxStructuralFirms;
  };
  const markets = groupBy(bids, marketKey);
  const i6Structural = { evaluated: 0, fired: 0 };
  const structuralMarkets = new Set<string>();
  for (const [k, list] of markets) if (isStructural(list)) { structuralMarkets.add(k); list.forEach((b) => structuralIds.add(b.id)); }
  const regionMarkets = groupBy(bids, regionKey);
  const structuralRegions = new Set<string>();
  for (const [k, list] of regionMarkets) if (isStructural(list)) { structuralRegions.add(k); list.forEach((b) => structuralIds.add(b.id)); }

  const cohorts = groupBy(bids.filter((b) => isCompetitive(b.method)), cohortKey);

  const relativeCaseIndicator = (id: "I1" | "I2", stat: (b: Bid) => { v: number; actors: string[] } | null, lowIsFire: boolean): void => {
    for (const list of cohorts.values()) {
      const items = list.map((b) => ({ b, s: stat(b) })).filter((x): x is { b: Bid; s: { v: number; actors: string[] } } => x.s !== null);
      if (items.length === 0) continue;
      if (items.length < cfg.minCohort) { items.forEach((x) => smallCohortIds.add(x.b.id)); continue; }
      const values = items.map((x) => x.s.v);
      const stats = id === "I1" ? thirdNeighborDistance(values) : values;
      const thr = quantile(stats.slice().sort((a, b) => a - b), cfg.alpha);
      cohortThresholds.push({ indicator: id, key: cohortKey(items[0]!.b), size: items.length, threshold: thr });
      if (thr <= 0) notes.push(`${id}: 집단 ${cohortKey(items[0]!.b)}은 값이 같은 건이 많아 임계가 0이므로 발동이 없다(동점 집중, 제도상 정상 가능)`);
      let fired = 0;
      items.forEach((x, i) => {
        const hit = lowIsFire ? stats[i]! < thr : stats[i]! > thr;
        if (hit) fired++;
        for (const a of x.s.actors) { const f = acc(a, id); f.n++; if (hit) f.k++; }
      });
      record(id, items.length, fired);
    }
  };

  relativeCaseIndicator("I1", (b) => (b.winnerRate === undefined ? null : { v: b.winnerRate, actors: [b.winnerId] }), true);
  relativeCaseIndicator("I2", (b) => {
    const vals = b.bidAmounts ? Object.values(b.bidAmounts) : [];
    if (vals.length < 3) return null;
    return { v: sd(vals) / mean(vals), actors: Object.keys(b.bidAmounts!) };
  }, true);

  // I6: 절대 기준(응찰 업체 수 <= smallBidders). 귀무 확률은 집단 전체 발동률로 대체한다.
  {
    let evaluated = 0, fired = 0;
    for (const b of bids) {
      if (!isCompetitive(b.method) || b.bidders.length === 0) continue;
      if (structuralMarkets.has(marketKey(b))) {
        i6Structural.evaluated++;
        if (b.bidders.length <= cfg.smallBidders) i6Structural.fired++;
        continue;
      }
      evaluated++;
      const hit = b.bidders.length <= cfg.smallBidders;
      if (hit) fired++;
      for (const a of b.bidders) { const f = acc(a, "I6"); f.n++; if (hit) f.k++; }
    }
    record("I6", evaluated, fired);
    nullP0.I6 = Math.min(0.5, Math.max(cfg.alpha, evaluated ? fired / evaluated : cfg.alpha));
  }

  // I3: 시장 내 낙찰 교대 지수(순열검정). 소수 업체(2~4곳) 시장만 평가한다.
  {
    let evaluated = 0, fired = 0;
    for (const [key, list] of markets) {
      if (structuralMarkets.has(key)) continue;
      const seq = list.slice().sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map((b) => b.winnerId);
      const distinct = new Set(seq);
      if (distinct.size < 2 || distinct.size > 4) continue;
      const alt = (s: string[]): number => { let c = 0; for (let i = 1; i < s.length; i++) if (s[i] !== s[i - 1]) c++; return c / (s.length - 1); };
      const obs = alt(seq);
      const rnd = mulberry32(hashString(key) ^ cfg.seed);
      let ge = 0;
      for (let t = 0; t < cfg.permI3; t++) if (alt(shuffle(seq, rnd)) >= obs - 1e-12) ge++;
      const p = (1 + ge) / (1 + cfg.permI3);
      const hit = p <= cfg.alpha;
      evaluated++;
      if (hit) fired++;
      for (const f of distinct) { const a = acc(f, "I3"); a.n++; if (hit) a.k++; }
    }
    record("I3", evaluated, fired);
  }

  // I4: 시·도 시장 안에서 업체별 낙찰 시·군·구 집합의 평균 쌍별 Jaccard가 낮을수록(영업 지역 분할) 발동.
  {
    const evals: { key: string; o: number; actors: string[] }[] = [];
    for (const [key, list] of regionMarkets) {
      if (structuralRegions.has(key)) continue;
      const wins = new Map<string, { count: number; areas: Set<string> }>();
      for (const b of list) {
        const w = wins.get(b.winnerId) ?? { count: 0, areas: new Set<string>() };
        w.count++; w.areas.add(b.sigungu); wins.set(b.winnerId, w);
      }
      const active = [...wins.entries()].filter(([, w]) => w.count >= 2);
      if (active.length < 3) continue;
      let sum = 0, pairs = 0;
      for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
        const a = active[i]![1].areas, b = active[j]![1].areas;
        const inter = [...a].filter((x) => b.has(x)).length;
        sum += inter / (a.size + b.size - inter); pairs++;
      }
      evals.push({ key, o: sum / pairs, actors: active.map(([f]) => f) });
    }
    if (evals.length >= cfg.minI4Markets) {
      const thr = quantile(evals.map((e) => e.o).sort((a, b) => a - b), cfg.alpha);
      let fired = 0;
      for (const e of evals) {
        const hit = e.o < thr;
        if (hit) fired++;
        for (const f of e.actors) { const a = acc(f, "I4"); a.n++; if (hit) a.k++; }
      }
      record("I4", evals.length, fired);
    } else notes.push(`I4: 평가 가능한 시도 시장 ${evals.length}곳으로 상대 기준 최소 ${cfg.minI4Markets}곳에 못 미쳐 계산하지 않음`);
  }

  // I5: 업체 쌍 동반 응찰 점수의 업체별 최대값을 무작위 응찰(같은 시·도 풀) 순열과 비교.
  {
    const eligible = bids.filter((b) => isCompetitive(b.method) && b.bidders.length >= 2);
    const worldStats = (lists: string[][]): { s: Map<string, number>; n: Map<string, number>; c: Map<string, number> } => {
      const n = new Map<string, number>();
      const pair = new Map<string, number>();
      for (const l of lists) {
        const u = [...new Set(l)].sort();
        for (const f of u) n.set(f, (n.get(f) ?? 0) + 1);
        for (let i = 0; i < u.length; i++) for (let j = i + 1; j < u.length; j++) { const k = `${u[i]}\u0000${u[j]}`; pair.set(k, (pair.get(k) ?? 0) + 1); }
      }
      const s = new Map<string, number>();
      const c = new Map<string, number>();
      for (const [k, cnt] of pair) {
        if (cnt < 3) continue;
        const [a, b] = k.split("\u0000") as [string, string];
        const score = cnt / Math.sqrt(n.get(a)! * n.get(b)!);
        for (const f of [a, b]) if (score > (s.get(f) ?? 0)) { s.set(f, score); c.set(f, cnt); }
      }
      return { s, n, c };
    };
    const obs = worldStats(eligible.map((b) => b.bidders));
    const ge = new Map<string, number>();
    const chains = [...groupBy(eligible, marketKey).entries()].map(([key, list]) => {
      const cb = new Curveball(list.map((b) => b.bidders), mulberry32(hashString(key) ^ cfg.seed ^ 0x5bd1e995));
      cb.trade(3 * list.length);
      return { cb, n: list.length };
    });
    for (let t = 0; t < cfg.permI5; t++) {
      const lists: string[][] = [];
      for (const c of chains) { c.cb.trade(Math.ceil(1.5 * c.n)); lists.push(...c.cb.lists()); }
      const w = worldStats(lists);
      for (const [f, sv] of obs.s) if ((w.s.get(f) ?? 0) >= sv - 1e-12) ge.set(f, (ge.get(f) ?? 0) + 1);
    }
    let evaluated = 0, fired = 0;
    for (const [f, n] of obs.n) {
      const a = acc(f, "I5");
      a.n = n;
      if (n < cfg.minFirmN) continue;
      const sv = obs.s.get(f);
      const p = sv === undefined ? 1 : (1 + (ge.get(f) ?? 0)) / (1 + cfg.permI5);
      a.k = obs.c.get(f) ?? 0;
      a.p = p;
      a.direct = { status: p <= cfg.alpha && sv !== undefined ? "발동" : "비발동", n, k: a.k, p };
      evaluated++;
      if (a.direct.status === "발동") fired++;
    }
    record("I5", evaluated, fired);
  }

  return finish();

  function finish(): AnalysisResult {
    for (const id of INDICATORS) caseRates[id].rate = caseRates[id].evaluated ? caseRates[id].fired / caseRates[id].evaluated : 0;
    if (cfg.alpha) {
      for (const id of INDICATORS) {
        if (id === "I5") continue;
        const rows = [...firms.entries()].filter(([, a]) => a[id].n >= cfg.minFirmN);
        const ps = rows.map(([, a]) => binomTail(a[id].n, a[id].k, nullP0[id]));
        const qs = benjaminiHochberg(ps);
        rows.forEach(([, a], i) => { a[id].p = ps[i]; a[id].q = qs[i]; });
      }
    }
    const compCount = bids.filter((b) => isCompetitive(b.method)).length;
    if (compCount > 0 && smallCohortIds.size / compCount > 0.3) notes.push(`비교 집단 30건 미만으로 제외된 경쟁입찰이 ${(100 * smallCohortIds.size / compCount).toFixed(0)}%(30% 초과): 집단 정의(금액 구간 병합 등) 재검토 필요`);
    const results: FirmResult[] = [];
    for (const [firmId, a] of [...firms.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
      const ind = {} as Record<IndicatorId, IndicatorResult>;
      for (const id of INDICATORS) {
        const x = a[id];
        if (x.direct) { ind[id] = x.direct; continue; }
        if (x.n === 0) ind[id] = { status: "해당없음", n: 0, k: 0 };
        else if (x.n < cfg.minFirmN) ind[id] = { status: "표본부족", n: x.n, k: x.k };
        else ind[id] = { status: x.k > 0 && (x.q ?? 1) < cfg.alpha ? "발동" : "비발동", n: x.n, k: x.k, p: x.p, q: x.q };
      }
      results.push(gradeFirm(firmId, ind));
    }
    const gradeCounts = Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>;
    results.forEach((r) => gradeCounts[r.grade]++);
    return {
      config: cfg, firms: results, caseRates,
      excluded: { cancelled: bidsIn.length - bids.length, smallCohort: smallCohortIds.size, structuralMarket: structuralIds.size },
      notes, i6Structural, cohortThresholds, gradeCounts,
    };
  }
}

export function gradeFirm(firmId: string, ind: Record<IndicatorId, IndicatorResult>): FirmResult {
  const evaluable = (i: IndicatorId): boolean => ind[i].status === "발동" || ind[i].status === "비발동";
  let applicable = 0, fired = 0;
  for (const g of GROUPS) {
    const ids = INDICATORS.filter((i) => GROUP_OF[i] === g);
    if (ids.some(evaluable)) applicable++;
    if (ids.some((i) => ind[i].status === "발동")) fired++;
  }
  let grade: Grade;
  if (applicable === 0) grade = "표본부족";
  else if (applicable === 1) grade = "등급 없음(지표만 나열)";
  else if (fired === 0) grade = "비발동";
  else if (applicable === 3) grade = fired === 3 ? "중점 검토 후보" : fired === 2 ? "우선 검토" : "참고";
  else grade = fired === 2 ? "중점 검토 후보" : "참고";
  return { firmId, indicators: ind, applicableGroups: applicable, firedGroups: fired, grade, gradeLabel: `${fired}/${applicable}` };
}
