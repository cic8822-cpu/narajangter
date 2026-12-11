import { describe, it, expect } from "vitest";
import { binomTail, benjaminiHochberg, quantile } from "../src/analysis/stats.ts";
import { analyze, gradeFirm, thirdNeighborDistance } from "../src/analysis/engine.ts";
import { mean, sd } from "../src/analysis/stats.ts";
import { generateSynthetic, RING_FIRMS } from "../src/synthetic/generate.ts";
import { simulateNull } from "../src/analysis/simulate.ts";
import { INDICATORS, type IndicatorId, type IndicatorResult } from "../src/analysis/types.ts";

const FAST = { permI3: 200, permI5: 100, minI4Markets: 15 };

describe("수기 계산 예시", () => {
  it("이항 상단 확률: n=5,k=2 → 1-0.95^5-5*0.05*0.95^4", () => {
    const hand = 1 - Math.pow(0.95, 5) - 5 * 0.05 * Math.pow(0.95, 4);
    expect(binomTail(5, 2, 0.05)).toBeCloseTo(hand, 10);
    expect(hand).toBeCloseTo(0.0226, 4);
  });
  it("이항 상단 확률: n=10,k=4 ≈ 0.001028(비정상 예시), k=0은 1", () => {
    expect(binomTail(10, 4, 0.05)).toBeCloseTo(0.001028, 5);
    expect(binomTail(10, 0, 0.05)).toBe(1);
    expect(binomTail(10, 11, 0.05)).toBe(0);
  });
  it("정상 예시: n=10,k=1 → p≈0.4013 (발동 아님)", () => {
    expect(binomTail(10, 1, 0.05)).toBeCloseTo(1 - Math.pow(0.95, 10), 10);
  });
  it("BH 보정: [0.01,0.04,0.03,0.005] → [0.02,0.04,0.04,0.02]", () => {
    const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.005]);
    [0.02, 0.04, 0.04, 0.02].forEach((v, i) => expect(q[i]).toBeCloseTo(v, 10));
  });
  it("분위수 선형 보간: [1,2,3,4,5]의 5%는 1.2", () => {
    expect(quantile([1, 2, 3, 4, 5], 0.05)).toBeCloseTo(1.2, 10);
  });
});

describe("지표 정의 수기 계산", () => {
  it("I1: [1,2,4,7,11]의 3번째 이웃 거리는 [6,5,3,5,9]", () => {
    expect(thirdNeighborDistance([1, 2, 4, 7, 11])).toEqual([6, 5, 3, 5, 9]);
    expect(thirdNeighborDistance([11, 1, 7, 2, 4])).toEqual([9, 6, 5, 5, 3]);
  });
  it("I2: 투찰가 [90,100,110]의 변동계수 = 10/100 = 0.1", () => {
    expect(sd([90, 100, 110]) / mean([90, 100, 110])).toBeCloseTo(0.1, 12);
  });
  it("I6(절대 기준): 응찰 2곳 이하 건만 발동, 건수는 분모에서 제외되지 않는다", () => {
    const mk = (id: string, bidders: string[], day: string) => ({ id, date: `2025-04-${day}`, schoolYear: 2025, agencyType: "학교" as const, region: "R", sigungu: "S", method: "일반경쟁" as const, amount: 1e7, winnerId: bidders[0]!, bidders });
    const f = ["a", "b", "c", "d", "e", "f"];
    const bids = Array.from({ length: 12 }, (_, i) => mk(`b${i}`, i % 3 === 0 ? [f[i % 6]!, f[(i + 1) % 6]!] : [f[i % 6]!, f[(i + 1) % 6]!, f[(i + 2) % 6]!, f[(i + 3) % 6]!], String(1 + i).padStart(2, "0")));
    const r = analyze(bids, { minCohort: 5, permI3: 20, permI5: 20 });
    expect(r.caseRates.I6.evaluated).toBe(12);
    expect(r.caseRates.I6.fired).toBe(4);
  });
});

describe("등급 규칙(그룹 개수/적용 가능 그룹 수)", () => {
  const mk = (s: Record<IndicatorId, IndicatorResult["status"]>) =>
    Object.fromEntries(INDICATORS.map((i) => [i, { status: s[i], n: s[i] === "해당없음" ? 0 : 10, k: 0 }])) as Record<IndicatorId, IndicatorResult>;
  const base = { I1: "비발동", I2: "해당없음", I3: "비발동", I4: "해당없음", I5: "비발동", I6: "해당없음" } as const;
  it("3그룹 적용: 1=참고, 2=우선 검토, 3=중점 검토 후보", () => {
    expect(gradeFirm("a", mk({ ...base, I1: "발동" })).grade).toBe("참고");
    expect(gradeFirm("a", mk({ ...base, I1: "발동", I3: "발동" })).grade).toBe("우선 검토");
    expect(gradeFirm("a", mk({ ...base, I1: "발동", I3: "발동", I5: "발동" })).grade).toBe("중점 검토 후보");
  });
  it("같은 그룹 안에서 여러 지표가 발동해도 1로 센다", () => {
    expect(gradeFirm("a", mk({ ...base, I1: "발동", I2: "발동" })).firedGroups).toBe(1);
  });
  it("2그룹 적용: 2/2가 최상위, 1그룹 적용: 등급 없음, 표본부족은 적용 그룹에서 제외", () => {
    const two = { ...base, I3: "해당없음", I5: "해당없음", I2: "해당없음", I6: "비발동" } as const;
    expect(gradeFirm("a", mk({ ...two, I1: "발동", I6: "발동" })).grade).toBe("중점 검토 후보");
    expect(gradeFirm("a", mk({ ...two, I1: "발동" })).gradeLabel).toBe("1/2");
    const one = { I1: "발동", I2: "해당없음", I3: "표본부족", I4: "해당없음", I5: "표본부족", I6: "해당없음" } as const;
    expect(gradeFirm("a", mk(one)).grade).toBe("등급 없음(지표만 나열)");
  });
});

describe("합성 데이터 분석", () => {
  const nullBids = generateSynthetic({ seed: 11 });
  const nullRes = analyze(nullBids, FAST);
  it("I1·I2 건 단위 발동률이 [3%,7%] 범위", () => {
    for (const id of ["I1", "I2"] as const) {
      expect(nullRes.caseRates[id].evaluated).toBeGreaterThan(300);
      expect(nullRes.caseRates[id].rate).toBeGreaterThanOrEqual(0.03);
      expect(nullRes.caseRates[id].rate).toBeLessThanOrEqual(0.07);
    }
  });
  it("I4 시장 단위 발동률은 7% 이하(이산 통계라 보수적)", () => {
    expect(nullRes.caseRates.I4.evaluated).toBeGreaterThanOrEqual(15);
    expect(nullRes.caseRates.I4.rate).toBeLessThanOrEqual(0.07 + 1e-9);
  });
  it("I3: 낙찰이 3개 업체에 몰린 시장에서 무작위 순서면 발동률 7% 이하", () => {
    const r = analyze(generateSynthetic({ seed: 5, regions: 25, concentratedShare: 1, negotiatedShare: 0 }), FAST);
    expect(r.caseRates.I3.evaluated).toBeGreaterThanOrEqual(50);
    expect(r.caseRates.I3.rate).toBeLessThanOrEqual(0.07 + 1e-9);
  });
  it("한계(의도): 소수 업체가 한 시장의 모든 입찰에 늘 함께 들어가는 집중 시장은 시장 조건부 귀무 때문에 I5로 탐지하지 않는다", () => {
    const bids = generateSynthetic({ seed: 5, regions: 10, concentratedShare: 1 });
    const r = analyze(bids, FAST);
    expect(r.caseRates.I5.rate).toBeLessThanOrEqual(0.07);
    expect(r.gradeCounts["참고"] / r.firms.length).toBeLessThan(0.1);
    const sim = simulateNull(bids, FAST, 20, 2);
    expect(sim.statement).toContain("p̂=");
  });
  it("귀무 데이터에서 중점 검토 후보가 나오지 않는다", () => {
    expect(nullRes.gradeCounts["중점 검토 후보"]).toBe(0);
  });
  it("심어 둔 교대·근접 투찰·동반 응찰 업체가 모두 중점 검토 후보", () => {
    const bids = generateSynthetic({ seed: 11, ringSigungu: 8 });
    const res = analyze(bids, FAST);
    for (const f of RING_FIRMS) {
      const r = res.firms.find((x) => x.firmId === f)!;
      expect(["중점 검토 후보", "우선 검토"]).toContain(r.grade);
      expect(r.firedGroups).toBeGreaterThanOrEqual(2);
    }
  });
  it("같은 입력·시드는 결과가 같다(재현성)", () => {
    expect(JSON.stringify(analyze(nullBids, FAST).gradeCounts)).toBe(JSON.stringify(nullRes.gradeCounts));
  });
  it("취소 건은 계산에서 제외하고 건수를 보고한다", () => {
    const withCancel = nullBids.map((b, i) => (i < 5 ? { ...b, cancelled: true } : b));
    expect(analyze(withCancel, FAST).excluded.cancelled).toBe(5);
  });
  it("작은 집단은 참고용으로 계산에서 빠지고 건수가 보고된다", () => {
    const small = nullBids.filter((b) => b.method === "일반경쟁").slice(0, 40);
    const r = analyze(small, { ...FAST, minCohort: 30 });
    expect(r.excluded.smallCohort + r.excluded.structuralMarket).toBeGreaterThan(0);
  });
  it("응찰 참여 빈도가 업체마다 달라도(독립 입찰) I5 발동률이 부풀지 않고 중점 후보가 없다", () => {
    for (const seed of [7, 8]) {
      const r = analyze(generateSynthetic({ seed, regions: 20, skew: 1.2 }), FAST);
      expect(r.caseRates.I5.evaluated).toBeGreaterThan(100);
      expect(r.caseRates.I5.rate).toBeLessThanOrEqual(0.1);
      expect(r.gradeCounts["중점 검토 후보"]).toBe(0);
    }
  });
  it("심어 둔 업체가 있으면 시뮬레이션이 후보(중점·우선)를 귀무와 구별한다", () => {
    const bids = generateSynthetic({ seed: 11, regions: 10, ringSigungu: 6 });
    const sim = simulateNull(bids, { permI3: 100, permI5: 60, minI4Markets: 8 }, 20, 4);
    expect(sim.flagged.actual).toBeGreaterThanOrEqual(3);
    expect(sim.indistinguishable).toBe(false);
    expect(sim.statement).toContain("담합 판정이 아님");
  });
  it("업체가 홈 시·군·구에서 주로 응찰하는 독립 입찰에서도 I5가 부풀지 않고 시뮬레이션이 귀무와 구별하지 않는다", () => {
    const small = { permI3: 100, permI5: 60, minI4Markets: 8 };
    const r = analyze(generateSynthetic({ seed: 31, regions: 20, homeBias: 6 }), FAST);
    expect(r.caseRates.I5.evaluated).toBeGreaterThan(100);
    expect(r.caseRates.I5.rate).toBeLessThanOrEqual(0.1);
    const sims = [31, 32, 33].map((sd) => simulateNull(generateSynthetic({ seed: sd, regions: 10, homeBias: 6 }), small, 24, sd));
    expect(sims.filter((x) => x.indistinguishable).length).toBeGreaterThanOrEqual(2);
  });
  it("이질 참여 귀무 데이터도 시뮬레이션이 귀무와 구별하지 않는다(시드 3개 중 2개 이상)", () => {
    const small = { permI3: 100, permI5: 60, minI4Markets: 8 };
    const sims = [7, 8, 9].map((s) => simulateNull(generateSynthetic({ seed: s, regions: 10, skew: 1.2 }), small, 24, s));
    expect(sims.filter((x) => x.indistinguishable).length).toBeGreaterThanOrEqual(2);
  });
  it("순열 시뮬레이션: 순수 귀무 데이터는 대부분 귀무와 구별되지 않는다(95% 구간이므로 시드 4개 중 3개 이상)", () => {
    const small = { permI3: 100, permI5: 60, minI4Markets: 8 };
    const sims = [21, 22, 23, 24].map((s) => simulateNull(generateSynthetic({ seed: s, regions: 10 }), small, 24, s));
    expect(sims[0]!.runs).toBe(24);
    expect(sims[0]!.bands.length).toBe(6);
    expect(sims.filter((x) => x.indistinguishable).length).toBeGreaterThanOrEqual(3);
    for (const x of sims) expect(x.bands.find((b) => b.grade === "중점 검토 후보")!.actual).toBe(0);
  });
});
