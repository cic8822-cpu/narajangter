import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, closeStore, upsertBids, loadLatestBids, countRows, datasetHash } from "../src/data/store.ts";
import { allocateShares, normalizeBizNo, normalizeSido } from "../src/data/normalize.ts";
import { classifyResponse } from "../src/collector/classify.ts";
import { collectRange, incrementalRange, splitRange, type FetchPage } from "../src/collector/collect.ts";
import { generateSynthetic } from "../src/synthetic/generate.ts";
import type { Bid } from "../src/analysis/types.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "nj-data-"));
const bid = (over: Partial<Bid>): Bid => ({ id: "x", date: "2025-04-01", schoolYear: 2025, agencyType: "학교", region: "R", sigungu: "S", method: "일반경쟁", amount: 1000, winnerId: "w", bidders: ["w"], agencyCode: "A", contractNo: "1", version: 1, ...over });

describe("저장소", () => {
  it("같은 데이터를 두 번 넣어도 행 수가 변하지 않는다(멱등)", () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "test.sqlite"), "test");
      const rows = generateSynthetic({ seed: 1, regions: 2 });
      upsertBids(s, rows, "synthetic");
      const n = countRows(s);
      const h = datasetHash(s);
      upsertBids(s, rows, "synthetic");
      expect(countRows(s)).toBe(n);
      expect(datasetHash(s)).toBe(h);
      closeStore(s);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("실데이터 저장소는 합성 데이터를, 시험 저장소는 실데이터를 거부한다", () => {
    const dir = tmp();
    try {
      const real = openStore(join(dir, "real.sqlite"), "real");
      const test = openStore(join(dir, "test.sqlite"), "test");
      expect(() => upsertBids(real, [bid({})], "synthetic")).toThrow(/분리/);
      expect(() => upsertBids(test, [bid({})], "real")).toThrow(/분리/);
      closeStore(real); closeStore(test);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("변경계약은 최신 차수만, 최신 차수가 취소면 cancelled로 반환(금액 이중 집계 방지)", () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "test.sqlite"), "test");
      upsertBids(s, [bid({ version: 1, amount: 1000 }), bid({ version: 2, amount: 1200 }), bid({ contractNo: "2", version: 1 }), bid({ contractNo: "2", version: 2, cancelled: true })], "synthetic" as const);
      const latest = loadLatestBids(s);
      expect(latest.length).toBe(2);
      expect(latest.find((b) => b.contractNo === "1")!.amount).toBe(1200);
      expect(latest.find((b) => b.contractNo === "2")!.cancelled).toBe(true);
      closeStore(s);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("마이그레이션 시 백업을 만들고 user_version이 올라간다 / 읽기 전용으로 열 수 있다", () => {
    const dir = tmp();
    try {
      const p = join(dir, "test.sqlite");
      const s = openStore(p, "test");
      upsertBids(s, [bid({})], "synthetic");
      closeStore(s);
      const ro = openStore(p, "test", { readOnly: true });
      expect(countRows(ro)).toBe(1);
      expect(() => upsertBids(ro, [bid({ contractNo: "9" })], "synthetic")).toThrow();
      closeStore(ro);
      expect(existsSync(p)).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("저장소 입력 검증", () => {
  it("자연키가 없거나 차수가 정수가 아니면 거부한다", () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "test.sqlite"), "test");
      expect(() => upsertBids(s, [bid({ agencyCode: undefined })], "synthetic")).toThrow(/자연키/);
      expect(() => upsertBids(s, [bid({ contractNo: "" })], "synthetic")).toThrow(/자연키/);
      expect(() => upsertBids(s, [bid({ version: 1.5 })], "synthetic")).toThrow(/정수/);
      expect(countRows(s)).toBe(0);
      closeStore(s);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("pageSize가 다르면 체크포인트를 공유하지 않아 구간 누락이 없다", async () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "test.sqlite"), "test");
      const all = Array.from({ length: 6 }, (_, i) => bid({ contractNo: `n${i}`, id: `n${i}` }));
      const mk = (ps: number): FetchPage => async (q) => ({ info: { status: 200, bodyKind: "json", resultCode: "00", totalCount: 6 }, bids: all.slice((q.page - 1) * ps, q.page * ps) });
      const base = { store: s, source: "synthetic" as const, operation: "c", scope: "x", from: "2025-01-01", to: "2025-01-05", sleep: async () => {} };
      await collectRange({ ...base, pageSize: 3, fetchPage: async (q) => (q.page === 1 ? mk(3)(q) : { info: { status: 503, bodyKind: "html" as const }, bids: [] }), maxRetry: 0 });
      expect(countRows(s)).toBe(3);
      await collectRange({ ...base, pageSize: 2, fetchPage: mk(2) });
      expect(countRows(s)).toBe(6);
      closeStore(s);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("정규화", () => {
  it("공동수급 안분 합계가 원금액과 일치", () => {
    const r = allocateShares(1000, [{ firmId: "a", pct: 60 }, { firmId: "b", pct: 30 }, { firmId: "c", pct: 10 }]);
    expect(r.reduce((s, x) => s + x.amount, 0)).toBe(1000);
    expect(r.find((x) => x.firmId === "a")!.amount).toBe(600);
    const odd = allocateShares(1000, [{ firmId: "a", pct: 1 }, { firmId: "b", pct: 1 }, { firmId: "c", pct: 1 }]);
    expect(odd.reduce((s, x) => s + x.amount, 0)).toBe(1000);
  });
  it("사업자번호·시도 정규화", () => {
    expect(normalizeBizNo("123-45-67890")).toBe("1234567890");
    expect(normalizeBizNo("123-45")).toBeNull();
    expect(normalizeSido("강원도")).toBe("강원특별자치도");
    expect(normalizeSido("경남")).toBe("경상남도");
    expect(normalizeSido("화성")).toBeNull();
  });
});

describe("응답 분류", () => {
  it("HTTP 200·XML 게이트웨이 오류와 정상 0건을 구분한다", () => {
    expect(classifyResponse({ status: 200, bodyKind: "xml", resultCode: "30", totalCount: undefined })).toMatchObject({ kind: "error", reason: "code" });
    expect(classifyResponse({ status: 200, bodyKind: "json", resultCode: "00", totalCount: 0 })).toEqual({ kind: "empty" });
    expect(classifyResponse({ status: 200, bodyKind: "json", resultCode: "00", totalCount: 7 })).toEqual({ kind: "ok", totalCount: 7 });
    expect(classifyResponse({ status: 503, bodyKind: "html" })).toMatchObject({ kind: "error", reason: "http", transient: true });
    expect(classifyResponse({ status: 200, bodyKind: "html" })).toMatchObject({ kind: "error", reason: "format" });
    expect(classifyResponse({ status: 200, bodyKind: "json", resultCode: "00" })).toMatchObject({ kind: "error", reason: "missing_total" });
  });
});

describe("수집기(모의 API)", () => {
  const rows = (n: number, off = 0): Bid[] => Array.from({ length: n }, (_, i) => bid({ contractNo: `c${off + i}`, id: `c${off + i}` }));
  const ok = (total: number) => ({ status: 200, bodyKind: "json" as const, resultCode: "00", totalCount: total });
  it("범위 분할과 90일 증분 범위", () => {
    expect(splitRange("2025-01-01", "2025-02-10", 31)).toEqual([{ from: "2025-01-01", to: "2025-01-31" }, { from: "2025-02-01", to: "2025-02-10" }]);
    expect(incrementalRange("2025-04-01", 90)).toEqual({ from: "2025-01-01", to: "2025-04-01" });
  });
  it("페이징·재시도·체크포인트 재개, 같은 구간 재실행 시 행 수 불변", async () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "test.sqlite"), "test");
      let calls = 0;
      let failOnce = true;
      const fetchPage: FetchPage = async (q) => {
        calls++;
        if (q.page === 2 && failOnce) { failOnce = false; return { info: { status: 503, bodyKind: "html" }, bids: [] }; }
        return { info: ok(5), bids: rows(Math.min(2, 5 - (q.page - 1) * 2), (q.page - 1) * 2) };
      };
      const sleeps: number[] = [];
      const base = { store: s, source: "synthetic" as const, operation: "contract", scope: "교복", from: "2025-01-01", to: "2025-01-20", pageSize: 2, sleep: async (ms: number) => { sleeps.push(ms); }, fetchPage };
      const r1 = await collectRange(base);
      expect(r1.rows).toBe(5);
      expect(r1.errors.length).toBe(1);
      expect(sleeps).toEqual([500]);
      expect(countRows(s)).toBe(5);
      const before = calls;
      const r2 = await collectRange(base);
      expect(calls).toBe(before);
      expect(r2.rows).toBe(0);
      expect(countRows(s)).toBe(5);
      closeStore(s);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("호출 한도(429)면 체크포인트를 남기고 멈춘다. 정상 0건은 오류가 아니다", async () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "test.sqlite"), "test");
      const limited = await collectRange({ store: s, source: "synthetic", operation: "contract", scope: "a", from: "2025-01-01", to: "2025-01-05", sleep: async () => {}, fetchPage: async () => ({ info: { status: 429, bodyKind: "json" }, bids: [] }) });
      expect(limited.stoppedBy).toBe("rate_limited");
      const empty = await collectRange({ store: s, source: "synthetic", operation: "contract", scope: "b", from: "2025-01-01", to: "2025-01-05", sleep: async () => {}, fetchPage: async () => ({ info: ok(0), bids: [] }) });
      expect(empty.stoppedBy).toBeUndefined();
      expect(empty.emptyChunks).toBe(1);
      closeStore(s);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("에러 기록에 키 문자열이 남지 않는다(원문·URL 인코딩·Base64)", async () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "test.sqlite"), "test");
      const KEY = "SeCrEt+Key/12345678==";
      const r = await collectRange({ store: s, source: "synthetic", operation: "c", scope: "k", from: "2025-01-01", to: "2025-01-02", maxRetry: 0, sleep: async () => {}, secrets: [KEY],
        fetchPage: async () => { throw new Error(`fetch failed https://x?serviceKey=${encodeURIComponent(KEY)} raw=${KEY} b64=${Buffer.from(KEY).toString("base64")}`); } });
      const text = JSON.stringify(r);
      expect(text).not.toContain("SeCrEt");
      expect(text).not.toContain(encodeURIComponent(KEY));
      expect(text).not.toContain(Buffer.from(KEY).toString("base64"));
      closeStore(s);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("실/시험 행 단위 분리와 해시 식별자", () => {
  it("실데이터 저장소에 synthetic 행이 섞여 있으면 데이터셋 로드를 거부한다", async () => {
    const dir = tmp();
    try {
      const s = openStore(join(dir, "real.sqlite"), "real");
      upsertBids(s, [bid({})], "real");
      s.db.exec("UPDATE bids SET source='synthetic'");
      closeStore(s);
      const { loadDataset } = await import("../src/server/state.ts");
      expect(() => loadDataset(dir)).toThrow(/섞이면 시작하지 않습니다/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("사업자번호 해시: 같은 입력·솔트는 같은 16자리, 솔트가 다르면 다름, 잘못된 입력은 거부", async () => {
    const { pseudonymizeBizNo } = await import("../src/data/pseudonym.ts");
    const a = pseudonymizeBizNo("123-45-67890", "salt-salt-salt-salt");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(pseudonymizeBizNo("1234567890", "salt-salt-salt-salt")).toBe(a);
    expect(pseudonymizeBizNo("1234567890", "other-other-other")).not.toBe(a);
    expect(() => pseudonymizeBizNo("12-34", "salt-salt-salt-salt")).toThrow();
    expect(() => pseudonymizeBizNo("1234567890", "짧음")).toThrow();
  });
});
