import type { Bid } from "../analysis/types.ts";
import type { Store } from "../data/store.ts";
import { upsertBids } from "../data/store.ts";
import { classifyResponse, type ResponseInfo } from "./classify.ts";
import { maskSecrets, secretsFromEnv } from "../security/mask.ts";

export interface PageResult { info: ResponseInfo; bids: Bid[] }
export type FetchPage = (q: { operation: string; scope: string; from: string; to: string; page: number; pageSize: number }) => Promise<PageResult>;

export interface CollectOptions {
  store: Store;
  source: "real" | "synthetic";
  operation: string;
  scope: string;
  from: string;
  to: string;
  pageSize?: number;
  chunkDays?: number;
  maxRetry?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  fetchPage: FetchPage;
  secrets?: string[];
}
export interface CollectSummary { pages: number; rows: number; emptyChunks: number; errors: string[]; stoppedBy?: "rate_limited" | "error"; resumedPages: number }

const day = 86400000;
const iso = (t: number): string => new Date(t).toISOString().slice(0, 10);

export function splitRange(from: string, to: string, chunkDays: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += chunkDays * day) out.push({ from: iso(t), to: iso(Math.min(t + (chunkDays - 1) * day, Date.parse(to))) });
  return out;
}

/** 증분 수집 범위: 마지막 수집일 대신 최근 lookbackDays(기본 90일)를 항상 다시 조회해 소급 변경을 반영한다. */
export function incrementalRange(today: string, lookbackDays = 90): { from: string; to: string } {
  return { from: iso(Date.parse(today) - lookbackDays * day), to: today };
}

function getCheckpoint(s: Store, op: string, scope: string, from: string, to: string): { page: number; status: string } | undefined {
  return s.db.prepare("SELECT page, status FROM checkpoints WHERE operation=? AND scope=? AND range_start=? AND range_end=?").get(op, scope, from, to) as { page: number; status: string } | undefined;
}
function setCheckpoint(s: Store, op: string, scope: string, from: string, to: string, page: number, total: number | null, status: string): void {
  s.db.prepare(
    `INSERT INTO checkpoints(operation,scope,range_start,range_end,page,total,status,updated_at) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(operation,scope,range_start,range_end) DO UPDATE SET page=excluded.page,total=excluded.total,status=excluded.status,updated_at=excluded.updated_at`,
  ).run(op, scope, from, to, page, total, status, new Date().toISOString());
}

export async function collectRange(o: CollectOptions): Promise<CollectSummary> {
  const pageSize = o.pageSize ?? 100;
  const secrets = o.secrets ?? secretsFromEnv();
  const scopeKey = `${o.scope}#ps${pageSize}`;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const sum: CollectSummary = { pages: 0, rows: 0, emptyChunks: 0, errors: [], resumedPages: 0 };
  for (const chunk of splitRange(o.from, o.to, o.chunkDays ?? 31)) {
    const cp = getCheckpoint(o.store, o.operation, scopeKey, chunk.from, chunk.to);
    if (cp?.status === "done") { sum.resumedPages += cp.page; continue; }
    let page = (cp?.page ?? 0) + 1;
    sum.resumedPages += cp?.page ?? 0;
    for (;;) {
      let result: PageResult | undefined;
      for (let attempt = 0; attempt <= (o.maxRetry ?? 3); attempt++) {
        try {
          const r = await o.fetchPage({ operation: o.operation, scope: o.scope, from: chunk.from, to: chunk.to, page, pageSize });
          const c = classifyResponse(r.info);
          if (c.kind !== "error") { result = r; break; }
          sum.errors.push(maskSecrets(`${chunk.from} p${page}: ${c.detail}`, secrets));
          if (r.info.status === 429) { setCheckpoint(o.store, o.operation, scopeKey, chunk.from, chunk.to, page - 1, null, "rate_limited"); sum.stoppedBy = "rate_limited"; return sum; }
          if (!c.transient) { sum.stoppedBy = "error"; return sum; }
        } catch (e) {
          sum.errors.push(maskSecrets(`${chunk.from} p${page}: ${(e as Error).message}`, secrets));
        }
        await sleep((o.baseDelayMs ?? 500) * 2 ** attempt);
      }
      if (!result) { sum.stoppedBy = "error"; return sum; }
      const c = classifyResponse(result.info);
      if (c.kind === "empty") { sum.emptyChunks++; setCheckpoint(o.store, o.operation, scopeKey, chunk.from, chunk.to, 0, 0, "done"); break; }
      if (c.kind !== "ok") { sum.stoppedBy = "error"; return sum; }
      upsertBids(o.store, result.bids, o.source);
      sum.pages++; sum.rows += result.bids.length;
      const finished = page * pageSize >= c.totalCount;
      setCheckpoint(o.store, o.operation, scopeKey, chunk.from, chunk.to, page, c.totalCount, finished ? "done" : "partial");
      if (finished) break;
      page++;
    }
  }
  return sum;
}
