// 사용: npm run verify:phase -- P1  → evidence/P1.json (명령별 종료코드·시험 건수·커밋)
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const phase = process.argv[2];
if (!phase || !/^P[0-8]$/.test(phase)) { console.error("사용법: npm run verify:phase -- P0..P8"); process.exit(64); }
const run = (cmd: string): { code: number; out: string } => {
  const r = spawnSync(cmd, { shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, out: `${r.stdout}${r.stderr}` };
};
const dir = mkdtempSync(join(tmpdir(), "nj-verify-"));
const jsonOut = join(dir, "vitest.json");
const steps = [["lint", "npm run lint"], ["typecheck", "npm run typecheck"], ["build", "npm run build"], ["test", `npx vitest run --reporter=json --outputFile="${jsonOut}"`]] as const;
const results: Record<string, number> = {};
for (const [name, cmd] of steps) results[name] = run(cmd).code;
let tests = { total: 0, passed: 0, failed: 0 };
try {
  const j = JSON.parse(readFileSync(jsonOut, "utf8")) as { numTotalTests: number; numPassedTests: number; numFailedTests: number };
  tests = { total: j.numTotalTests, passed: j.numPassedTests, failed: j.numFailedTests };
} catch { /* 시험 결과 없음 */ }
const tracked = run("git ls-files").out.split(/\r?\n/).filter((f) => /(^|\/)\.env(\.|$)|api key|\.sqlite$|\.hwpx$/i.test(f) && !/\.env\.example$/.test(f));
const extras: Record<string, number> = {};
let notRun: string[] = [];
if (phase === "P7") {
  extras["package"] = run("npm run package").code;
  const vb = run("node scripts/verify-bundle.ts");
  extras["verify-bundle"] = vb.code;
  const m = vb.out.match(/\{[\s\S]*\}\s*$/);
  try { notRun = (JSON.parse(m?.[0] ?? "{}") as { skipped?: string[] }).skipped ?? []; } catch { notRun = ["verify-bundle 출력 해석 실패"]; }
}
const REQUIRED: Record<string, string[]> = {
  P1: ["tests/mask.test.ts", "tests/sqlite-driver.test.ts"], P2: ["tests/data.test.ts"], P3: ["tests/data.test.ts"],
  P4: ["tests/analysis.test.ts"], P5: ["tests/server.test.ts"], P6: ["tests/server.test.ts"], P7: ["tests/server.test.ts"], P0: [], P8: ["tests/analysis.test.ts", "tests/data.test.ts", "tests/server.test.ts"],
};
const missing = (REQUIRED[phase] ?? []).filter((f) => !existsSync(f));
const weak = readdirSync("tests").filter((f) => f.endsWith(".test.ts")).filter((f) => /\b(it|test|describe)\.(skip|only|todo)\(|\bx(it|describe)\(/.test(readFileSync(join("tests", f), "utf8")));
const floorFile = join("evidence", "_min-tests.json");
const floor = existsSync(floorFile) ? (JSON.parse(readFileSync(floorFile, "utf8")) as { min: number }).min : 0;
const decreased = tests.total < floor;
const git = run("git rev-parse --short HEAD").out.trim();
const dirty = run("git status --porcelain").out.trim().length > 0;
const ok = Object.values({ ...results, ...extras }).every((c) => c === 0) && tests.failed === 0 && tests.total > 0 && tracked.length === 0 && missing.length === 0 && weak.length === 0 && !decreased;
const evidence = { phase, ok, 시각: new Date().toISOString(), 종료코드: { ...results, ...extras }, 시험: tests, 추적된민감파일: tracked, 단계별필수시험누락: missing, skip·only·todo사용: weak, 시험수감소: decreased, 시험수하한: floor, 미실시: notRun, 커밋: git, 미커밋변경: dirty, node: process.version };
mkdirSync("evidence", { recursive: true });
if (ok && tests.total > floor) writeFileSync(floorFile, JSON.stringify({ min: tests.total }) + "\n", "utf8");
writeFileSync(join("evidence", `${phase}.json`), JSON.stringify(evidence, null, 2) + "\n", "utf8");
console.log(JSON.stringify(evidence));
process.exit(ok ? 0 : 1);
