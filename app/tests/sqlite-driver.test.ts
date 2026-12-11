import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, statSync, existsSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// P1 드라이버 선택: node:sqlite 채택. 열기·쓰기·WAL checkpoint(TRUNCATE)·종료 후 단일 파일 복사·재오픈을 검증한다.
describe("node:sqlite", () => {
  it("checkpoint 후 단일 파일로 복사해도 데이터가 보존된다", () => {
    const dir = mkdtempSync(join(tmpdir(), "nj-"));
    try {
      const file = join(dir, "t.sqlite");
      const db = new DatabaseSync(file);
      db.exec("PRAGMA journal_mode=WAL; CREATE TABLE c(k TEXT PRIMARY KEY, v INT); INSERT INTO c VALUES('a',1),('b',2);");
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      db.close();
      const wal = file + "-wal";
      expect(!existsSync(wal) || statSync(wal).size === 0).toBe(true);
      const copy = join(dir, "copy.sqlite");
      copyFileSync(file, copy);
      const db2 = new DatabaseSync(copy);
      expect(db2.prepare("SELECT COUNT(*) AS n FROM c").get()).toMatchObject({ n: 2 });
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
