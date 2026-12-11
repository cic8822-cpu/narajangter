import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openStore, closeStore, loadLatestBids, upsertBids, datasetHash, countRows, type StoreKind } from "../data/store.ts";
import { generateSynthetic } from "../synthetic/generate.ts";
import { analyze } from "../analysis/engine.ts";
import type { AnalysisResult, Bid } from "../analysis/types.ts";
import type { SimulationResult } from "../analysis/simulate.ts";
import { DEFAULT_CONFIG, ENGINE_VERSION } from "../analysis/types.ts";
import { hashString } from "../analysis/rng.ts";

export const KEYWORDS = ["교복", "학생복", "동복", "하복", "체육복"];

export interface Dataset {
  kind: StoreKind;
  bids: Bid[];
  hash: string;
  count: number;
  from: string;
  to: string;
  loadedAt: string;
  analysis?: AnalysisResult;
  simulation?: SimulationResult;
  simProgress?: { done: number; total: number };
}

/** 기준 데이터셋 로드. 실데이터(data/real.sqlite)가 없으면 합성 시험 데이터(data/test.sqlite)를 만들어 쓴다. */
export function loadDataset(dataDir: string): Dataset {
  const baseline = join(dataDir, "baseline.sqlite");
  const realPath = existsSync(baseline) ? baseline : join(dataDir, "real.sqlite");
  const kind: StoreKind = existsSync(realPath) ? "real" : "test";
  const path = kind === "real" ? realPath : join(dataDir, "test.sqlite");
  const store = openStore(path, kind, { readOnly: realPath === baseline && kind === "real" });
  let hash: string, count: number, bids: Bid[];
  try {
    if (kind === "test" && countRows(store) === 0) upsertBids(store, generateSynthetic({ seed: 20261210, regions: 12, ringSigungu: 6 }), "synthetic");
    const expected = kind === "real" ? "real" : "synthetic";
    const mixed = (store.db.prepare("SELECT COUNT(*) AS n FROM bids WHERE source != ?").get(expected) as { n: number }).n;
    if (mixed > 0) throw new Error(`${kind} 저장소에 source가 ${expected}가 아닌 행이 ${mixed}건 있습니다. 실데이터와 시험 데이터가 섞이면 시작하지 않습니다`);
    hash = datasetHash(store);
    count = countRows(store);
    bids = loadLatestBids(store);
  } finally {
    closeStore(store);
  }
  const dates = bids.map((b) => b.date).sort();
  const ds: Dataset = { kind, bids, hash, count, from: dates[0] ?? "", to: dates[dates.length - 1] ?? "", loadedAt: new Date().toISOString() };
  const simFile = simulationFile(dataDir, hash);
  if (existsSync(simFile)) {
    try { ds.simulation = (JSON.parse(readFileSync(simFile, "utf8")) as { hash: string; result: SimulationResult }).result; } catch { /* 손상된 배치 결과는 무시 */ }
  }
  return ds;
}

/** 시뮬레이션 배치 결과 파일명: 데이터 해시 + 엔진 버전·설정 해시(설정이 바뀌면 옛 결과를 읽지 않는다). */
export function simulationFile(dataDir: string, hash: string): string {
  const cfg = hashString(JSON.stringify({ v: ENGINE_VERSION, ...DEFAULT_CONFIG })).toString(16);
  return join(dataDir, `simulation-${hash.slice(0, 12)}-${cfg}.json`);
}

export function getAnalysis(d: Dataset): AnalysisResult {
  d.analysis ??= analyze(d.bids);
  return d.analysis;
}

export interface Filters { from?: string; to?: string; q?: string; methods: string[]; regions: string[]; keywordOnly: boolean; extraKeywords: string[] }

export function parseFilters(p: URLSearchParams): Filters {
  const list = (k: string): string[] => (p.get(k) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return { from: p.get("from") || undefined, to: p.get("to") || undefined, q: p.get("q")?.trim() || undefined, methods: list("methods"), regions: list("regions"), keywordOnly: p.get("keywordOnly") === "1", extraKeywords: list("kw") };
}

export const keywordHit = (b: Bid, extra: string[] = []): boolean => [...KEYWORDS, ...extra].some((k) => (b.title ?? "").includes(k));

export function applyFilters(bids: Bid[], f: Filters): Bid[] {
  return bids.filter((b) =>
    !b.cancelled &&
    (!f.from || b.date >= f.from) && (!f.to || b.date <= f.to) &&
    (!f.q || (b.title ?? "").includes(f.q)) &&
    (f.methods.length === 0 || f.methods.includes(b.method)) &&
    (f.regions.length === 0 || f.regions.includes(b.region)) &&
    (!f.keywordOnly || keywordHit(b, f.extraKeywords)));
}
