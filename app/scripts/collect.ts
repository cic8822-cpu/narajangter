// 사용: node scripts/collect.ts [--from 2026-01-01] [--to 오늘] [--keyword 교복] —나라장터 계약정보(+개찰결과)를 7일 구간으로 받아 data/real.sqlite에 쌓는다. 체크포인트로 재개된다.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile, defaultEnvPath } from "../src/security/envpath.ts";
import { maskSecrets, secretsFromEnv } from "../src/security/mask.ts";
import { openStore, closeStore, countRows } from "../src/data/store.ts";
import { collectRange } from "../src/collector/collect.ts";
import { createNaraFetcher } from "../src/collector/nara.ts";

const arg = (name: string, def?: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.NJ_DATA_DIR ?? join(appDir, "data");
const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const from = arg("from", "2026-01-01")!;
const to = arg("to", today)!;
const keywords = process.argv.flatMap((a, i, all) => (a === "--keyword" ? [all[i + 1]!] : []));
if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) { console.error("사용법: node scripts/collect.ts [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--keyword 교복]"); process.exit(64); }

loadEnvFile(defaultEnvPath());
const key = process.env.NARA_SERVICE_KEY;
if (!key) { console.error("NARA_SERVICE_KEY가 없습니다. %LOCALAPPDATA%\\narajangteo-uniform\\.env 또는 화면의 API 키 설정으로 입력하세요."); process.exit(78); }

const store = openStore(join(dataDir, "real.sqlite"), "real");
const secrets = secretsFromEnv();
try {
  const before = countRows(store);
  for (const scope of keywords.length ? keywords : ["교복"]) {
    const s = await collectRange({ store, source: "real", operation: "contract", scope, from, to, chunkDays: 7, pageSize: 100, fetchPage: createNaraFetcher({ serviceKey: key }), secrets });
    console.log(`[${scope}] 쪽 ${s.pages}, 저장 ${s.rows}행, 빈 구간 ${s.emptyChunks}, 이어받은 쪽 ${s.resumedPages}${s.stoppedBy ? `, 중단: ${s.stoppedBy}` : ""}`);
    for (const e of s.errors.slice(0, 5)) console.log("  오류:", maskSecrets(e, secrets));
    if (s.stoppedBy === "rate_limited") { console.log("일일 호출 한도에 도달했습니다. 내일 같은 명령을 다시 실행하면 이어서 받습니다."); break; }
    if (s.stoppedBy) process.exitCode = 1;
  }
  console.log(`저장소 행 수: ${before} → ${countRows(store)} (${join(dataDir, "real.sqlite")})`);
} finally {
  closeStore(store);
}
