// 사용: node scripts/simulate.ts [횟수=1000] — 기준 데이터셋에 대해 귀무 시뮬레이션을 돌려 data/simulation-<해시>.json에 저장한다(서버가 시작 시 읽음).
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadDataset, simulationFile } from "../src/server/state.ts";
import { simulateNullAsync } from "../src/analysis/simulate.ts";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.NJ_DATA_DIR ?? join(appDir, "data");
const runs = Math.floor(Number(process.argv[2] ?? 1000));
if (!Number.isFinite(runs) || runs < 20) { console.error("사용법: node scripts/simulate.ts [횟수>=20, 기본 1000]"); process.exit(64); }
const d = loadDataset(dataDir);
const t0 = Date.now();
const result = await simulateNullAsync(d.bids, {}, runs, 1, (done) => { if (done % 20 === 0) console.log(`${done}/${runs} (${Math.round((Date.now() - t0) / 1000)}초)`); });
const file = simulationFile(dataDir, d.hash);
writeFileSync(file, JSON.stringify({ hash: d.hash, runs, result }, null, 2), "utf8");
console.log(result.statement, "\n저장:", file);
