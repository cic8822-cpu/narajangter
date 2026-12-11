import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Bid } from "../analysis/types.ts";

export type StoreKind = "real" | "test";
const SOURCE_OF: Record<StoreKind, "real" | "synthetic"> = { real: "real", test: "synthetic" };

const MIGRATIONS: string[] = [
  `CREATE TABLE bids(
     agency_code TEXT NOT NULL, contract_no TEXT NOT NULL, version INTEGER NOT NULL,
     id TEXT NOT NULL, date TEXT NOT NULL, school_year INTEGER NOT NULL, agency_type TEXT NOT NULL,
     region TEXT NOT NULL, sigungu TEXT NOT NULL, method TEXT NOT NULL, amount REAL NOT NULL,
     winner_id TEXT NOT NULL, winner_rate REAL, title TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
     source TEXT NOT NULL, bidders TEXT NOT NULL, bid_amounts TEXT,
     PRIMARY KEY (agency_code, contract_no, version));
   CREATE INDEX bids_date ON bids(date);
   CREATE TABLE checkpoints(
     operation TEXT NOT NULL, scope TEXT NOT NULL, range_start TEXT NOT NULL, range_end TEXT NOT NULL,
     page INTEGER NOT NULL, total INTEGER, status TEXT NOT NULL, updated_at TEXT NOT NULL,
     PRIMARY KEY (operation, scope, range_start, range_end));`,
];

export interface Store {
  kind: StoreKind;
  db: DatabaseSync;
  path: string;
}

export function openStore(path: string, kind: StoreKind, opts: { readOnly?: boolean } = {}): Store {
  if (!opts.readOnly) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { readOnly: opts.readOnly ?? false });
  if (!opts.readOnly) {
    db.exec("PRAGMA journal_mode=WAL");
    const v = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    for (let i = v; i < MIGRATIONS.length; i++) {
      if (i > 0 || v > 0) backup({ kind, db, path }, `${path}.v${i}.bak`);
      db.exec("BEGIN");
      db.exec(MIGRATIONS[i]!);
      db.exec(`PRAGMA user_version=${i + 1}`);
      db.exec("COMMIT");
    }
  }
  return { kind, db, path };
}

export function backup(s: Store, dest: string): void {
  if (existsSync(dest)) return;
  s.db.exec(`VACUUM INTO '${dest.replaceAll("'", "''")}'`);
}

export function closeStore(s: Store): void {
  try { s.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch { /* 읽기 전용 */ }
  s.db.close();
}

export function upsertBids(s: Store, bids: Bid[], source: "real" | "synthetic"): void {
  if (source !== SOURCE_OF[s.kind]) throw new Error(`${s.kind} 저장소에는 source=${SOURCE_OF[s.kind]} 데이터만 넣을 수 있습니다(실데이터와 시험 데이터 분리)`);
  const st = s.db.prepare(
    `INSERT INTO bids(agency_code,contract_no,version,id,date,school_year,agency_type,region,sigungu,method,amount,winner_id,winner_rate,title,cancelled,source,bidders,bid_amounts)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(agency_code,contract_no,version) DO UPDATE SET id=excluded.id,date=excluded.date,school_year=excluded.school_year,
       agency_type=excluded.agency_type,region=excluded.region,sigungu=excluded.sigungu,method=excluded.method,amount=excluded.amount,
       winner_id=excluded.winner_id,winner_rate=excluded.winner_rate,title=excluded.title,cancelled=excluded.cancelled,
       bidders=excluded.bidders,bid_amounts=excluded.bid_amounts`,
  );
  for (const b of bids) {
    if (!b.agencyCode || !b.contractNo) throw new Error(`자연키(기관코드, 계약번호)가 없는 행이 있습니다: ${b.id}`);
    if (!Number.isInteger(b.version ?? 1) || (b.version ?? 1) < 1) throw new Error(`변경차수는 1 이상의 정수여야 합니다: ${b.id}`);
  }
  s.db.exec("BEGIN");
  try {
    for (const b of bids) {
      st.run(b.agencyCode!, b.contractNo!, b.version ?? 1, b.id, b.date, b.schoolYear, b.agencyType, b.region, b.sigungu, b.method,
        b.amount, b.winnerId, b.winnerRate ?? null, b.title ?? null, b.cancelled ? 1 : 0, source, JSON.stringify(b.bidders), b.bidAmounts ? JSON.stringify(b.bidAmounts) : null);
    }
    s.db.exec("COMMIT");
  } catch (e) {
    s.db.exec("ROLLBACK");
    throw e;
  }
}

interface Row {
  agency_code: string; contract_no: string; version: number; id: string; date: string; school_year: number; agency_type: string;
  region: string; sigungu: string; method: string; amount: number; winner_id: string; winner_rate: number | null; title: string | null;
  cancelled: number; bidders: string; bid_amounts: string | null;
}

/** 자연키(기관코드, 계약번호)별 최신 유효 차수 1행만 반환한다. 최신 차수가 취소·해지면 cancelled=true로 반환해 합계에서 제외한다. */
export function loadLatestBids(s: Store): Bid[] {
  const rows = s.db.prepare(
    `SELECT b.* FROM bids b WHERE b.version = (SELECT MAX(version) FROM bids x WHERE x.agency_code=b.agency_code AND x.contract_no=b.contract_no) ORDER BY b.date, b.id`,
  ).all() as unknown as Row[];
  return rows.map((r) => ({
    id: r.id, date: r.date, schoolYear: r.school_year, agencyType: r.agency_type as Bid["agencyType"], region: r.region, sigungu: r.sigungu,
    method: r.method as Bid["method"], amount: r.amount, winnerId: r.winner_id, winnerRate: r.winner_rate ?? undefined,
    bidders: JSON.parse(r.bidders) as string[], bidAmounts: r.bid_amounts ? (JSON.parse(r.bid_amounts) as Record<string, number>) : undefined,
    cancelled: r.cancelled === 1, title: r.title ?? undefined, agencyCode: r.agency_code, contractNo: r.contract_no, version: r.version,
  }));
}

export function countRows(s: Store): number {
  return (s.db.prepare("SELECT COUNT(*) AS n FROM bids").get() as { n: number }).n;
}

export function datasetHash(s: Store): string {
  const h = createHash("sha256");
  for (const r of s.db.prepare("SELECT * FROM bids ORDER BY agency_code, contract_no, version").all()) h.update(JSON.stringify(r));
  return h.digest("hex");
}

export function copyBaselineToWork(baseline: string, work: string): void {
  if (!existsSync(work)) copyFileSync(baseline, work);
}
