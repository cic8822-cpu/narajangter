import { describe, it, expect } from "vitest";
import { anonCode, selectFirms, leakChecks, composeMain } from "../src/report/build.ts";
import { analyze } from "../src/analysis/engine.ts";
import { generateSynthetic } from "../src/synthetic/generate.ts";
import { INDICATORS, type AnalysisResult, type Bid, type FirmResult, type IndicatorId } from "../src/analysis/types.ts";
import type { Dataset } from "../src/server/state.ts";

const firm = (id: string, grade: FirmResult["grade"]): FirmResult => ({
  firmId: id, grade, gradeLabel: "3/3", applicableGroups: 3, firedGroups: 3,
  indicators: Object.fromEntries(INDICATORS.map((i) => [i, { status: "발동", n: 10, k: 5 }])) as FirmResult["indicators"],
});
const b = (id: string, region: string, bidders: string[]): Bid => ({ id, date: "2025-04-01", schoolYear: 2025, agencyType: "학교", region, sigungu: `${region}-하위`, method: "일반경쟁", amount: 1e7, winnerId: bidders[0]!, bidders });
const stub = (firms: FirmResult[]): AnalysisResult => ({ firms } as unknown as AnalysisResult);

describe("보고서 재식별 방지", () => {
  it("익명 코드: A→Z→AA→AB", () => {
    expect([anonCode(0), anonCode(25), anonCode(26), anonCode(27)]).toEqual(["A업체", "Z업체", "AA업체", "AB업체"]);
  });
  it("주 활동 시·도의 업체가 6곳 미만이면 개별 표기하지 않고 억제 건수로 센다", () => {
    const small = [b("1", "작은시도", ["x", "y", "z"]), b("2", "작은시도", ["x", "y"])];
    const r1 = selectFirms(small, stub([firm("x", "중점 검토 후보")]));
    expect(r1.listed.length).toBe(0);
    expect(r1.suppressed).toBe(1);
    const big = Array.from({ length: 8 }, (_, i) => b(`B${i}`, "큰시도", [`f${i}`, `f${(i + 1) % 8}`]));
    const r2 = selectFirms(big, stub([firm("f1", "우선 검토"), firm("f2", "참고")]), "seed");
    expect(r2.listed.length).toBe(1);
    expect(r2.listed[0]!.code).toMatch(/^[A-Z]+업체$/);
    expect(r2.suppressed).toBe(0);
  });
  it("참고 등급은 후보 목록에 넣지 않는다", () => {
    const big = Array.from({ length: 8 }, (_, i) => b(`B${i}`, "큰시도", [`f${i}`, `f${(i + 1) % 8}`]));
    expect(selectFirms(big, stub([firm("f1", "참고")])).listed.length).toBe(0);
  });
  it("코드 부여는 시드(데이터셋 해시)로 결정되며 식별자 정렬 순서와 무관하다", () => {
    const big = Array.from({ length: 12 }, (_, i) => b(`B${i}`, "큰시도", [`f${String(i).padStart(2, "0")}`, `f${String((i + 1) % 12).padStart(2, "0")}`]));
    const firms = ["f00", "f01", "f02", "f03", "f04", "f05"].map((f) => firm(f, "중점 검토 후보"));
    const a = selectFirms(big, stub(firms), "s1").listed.map((x) => `${x.r.firmId}:${x.code}`).join();
    expect(selectFirms(big, stub(firms), "s1").listed.map((x) => `${x.r.firmId}:${x.code}`).join()).toBe(a);
    expect(selectFirms(big, stub(firms), "s2").listed.map((x) => `${x.r.firmId}:${x.code}`).join()).not.toBe(a);
  });
  it("누출 점검: 2글자 시·군·구 이름, 업체 식별자, 금지어를 잡는다", () => {
    const d = { bids: [{ ...b("1", "서울", ["firm-abc"]), sigungu: "중구" }] } as unknown as Dataset;
    expect(leakChecks("본문에 중구가 있다", d).시군구미노출).toBe(false);
    expect(leakChecks("업체 firm-abc 가 있다", d).업체식별자미노출).toBe(false);
    expect(leakChecks("담합 의심 업체", d).금지어없음).toBe(false);
    expect(leakChecks("깨끗한 문장", d).시군구미노출).toBe(true);
  });
});

describe("보고서 본문 구성", () => {
  const bids = generateSynthetic({ seed: 11, regions: 10, ringSigungu: 6 });
  const a = analyze(bids, { permI3: 100, permI5: 60, minI4Markets: 8 });
  const d = { kind: "test", bids, hash: "a".repeat(64), count: bids.length, from: "2023-01-01", to: "2025-12-27", loadedAt: "" } as unknown as Dataset;
  const md = composeMain(d, a, selectFirms(bids, a, d.hash));
  it("소집단 억제와 금액 구간 표기, I6 제외분 병기, 후보 정의(중점·우선)", () => {
    expect(md).not.toMatch(/\d만원/);
    expect(md).toContain("구조적 제약 시장 제외 기준");
    expect(md).toContain("참고(후보 아님)");
    expect(md).toContain("(중점·우선)");
  });
  it("판정 표현과 시·군·구 이름이 본문에 없다", () => {
    for (const k of Object.values(leakChecks(md, d))) expect(k).toBe(true);
    expect(INDICATORS.length as number).toBe(6 as number);
    expect(("I1" as IndicatorId)).toBe("I1");
  });
});
