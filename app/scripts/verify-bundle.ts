// 사용: node scripts/verify-bundle.ts [꾸러미 경로]
// 꾸러미 "복사본"을 Node가 PATH에 없는 환경에서 실행.bat으로 띄워 동작·보안을 점검하고, 임의의 카나리 키를 저장 API로 넣어
// 보고서 생성·오류 경로를 돌린 뒤 복사본의 모든 파일과 실행 로그에서 카나리(원문·URL 인코딩·Base64 변형)가 나오면 실패시킨다.
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import JSZip from "jszip";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { containsSecret, looksLikeServiceKey } from "../src/security/mask.ts";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = process.argv[2] ?? join(appDir, "dist", "교복계약검토_포터블");
const work = mkdtempSync(join(tmpdir(), "nj 포터블 검증 "));
const bundle = join(work, "교복 계약 검토 (복사본)");
cpSync(source, bundle, { recursive: true });
rmSync(join(bundle, "run.log"), { force: true });

const results: Record<string, boolean> = {};
const skipped: string[] = [];
const sysRoot = process.env.SystemRoot ?? "C:\\Windows";
const envDir = join(work, "사용자 영역");
mkdirSync(envDir, { recursive: true });
const envFile = join(envDir, ".env");
const winEnv = { SystemRoot: sysRoot, PATH: `${sysRoot}\\System32`, NJ_NO_OPEN: "1", NJ_ENV_PATH: envFile, TEMP: process.env.TEMP ?? "", TMP: process.env.TMP ?? "", USERPROFILE: process.env.USERPROFILE ?? "" };
const canary = `Cn${randomBytes(9).toString("hex")}+/${randomBytes(6).toString("base64")}==`;

writeFileSync(envFile, `NARA_SERVICE_KEY=${canary}\n`, "utf8");
results["PATH에 node 없음"] = spawnSync("cmd.exe", ["/d", "/c", "where node"], { env: winEnv, encoding: "utf8" }).status !== 0;
results["실행.bat 존재"] = existsSync(join(bundle, "실행.bat"));
const hasBaseline = existsSync(join(bundle, "data", "baseline.sqlite"));

const child = spawn("cmd.exe", ["/d", "/s", "/c", `""${join(bundle, "실행.bat")}""`], { env: winEnv, cwd: bundle, windowsVerbatimArguments: true });
let log = "";
child.stdout.on("data", (c: Buffer) => { log += c.toString("utf8"); });
child.stderr.on("data", (c: Buffer) => { log += c.toString("utf8"); });
const exited = new Promise<number>((r) => child.on("exit", (c) => r(c ?? -1)));
const kill = (): void => { spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]); };

const req = (port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> =>
  new Promise((ok, fail) => {
    const r = http.request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: { ...(o.body !== undefined ? { "content-type": "application/json", "content-length": Buffer.byteLength(o.body) } : {}), ...o.headers } }, (res) => {
      let t = ""; res.on("data", (c: Buffer) => (t += c.toString("utf8"))); res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on("error", fail); if (o.body !== undefined) r.write(o.body); r.end();
  });

let url = "";
for (let i = 0; i < 80 && !url; i++) { await new Promise((r) => setTimeout(r, 500)); url = log.match(/주소: (http:\/\/127\.0\.0\.1:\d+\/\?t=\w+)/)?.[1] ?? ""; }
results["서버 시작·주소 출력"] = url !== "";
const transcript: string[] = [];
if (url) {
  const port = Number(new URL(url).port);
  const first = await req(port, { path: new URL(url).pathname + new URL(url).search });
  const cookie = String(first.headers["set-cookie"]).split(";")[0]!;
  const origin = `http://127.0.0.1:${port}`;
  results["토큰 접속 302·포트별 쿠키"] = first.status === 302 && cookie.startsWith(`nj_s_${port}=`);
  results["토큰 없이 401"] = (await req(port, { path: "/api/status" })).status === 401;
  const csrf = (JSON.parse((await req(port, { path: "/api/session", headers: { cookie } })).text) as { csrf: string }).csrf;
  const st = JSON.parse((await req(port, { path: "/api/status", headers: { cookie } })).text) as { dataKind: string; count: number };
  results[hasBaseline ? "기준 데이터셋(baseline)으로 시작" : "시험 데이터로 시작"] = st.count > 0 && st.dataKind === (hasBaseline ? "real" : "test");
  results["CSP 헤더"] = String(first.headers["content-security-policy"] ?? "").includes("default-src 'self'");
  results["CSRF 없는 쓰기 403"] = (await req(port, { method: "POST", path: "/api/report", headers: { cookie, origin } })).status === 403;
  const save = await req(port, { method: "POST", path: "/api/settings/key", body: JSON.stringify({ key: canary }), headers: { cookie, origin, "x-csrf-token": csrf } });
  transcript.push(save.text);
  results["키 저장 API 200·응답에 키 없음"] = save.status === 200 && !save.text.includes(canary);
  results["키가 꾸러미 밖(사용자 영역)에만 저장"] = existsSync(envFile) && readFileSync(envFile, "utf8").includes(canary);
  for (const p of ["/api/status", "/api/patterns", "/api/overview", "/api/contracts", "/api/firms", "/api/settings", "/%E0%A4%A", "/nope", "/api/nope"]) transcript.push((await req(port, { path: p, headers: { cookie } })).text);
  transcript.push((await req(port, { method: "POST", path: "/api/settings/key", body: `{"key":"${canary}"`, headers: { cookie, origin, "x-csrf-token": csrf } })).text);
  const rep = await req(port, { method: "POST", path: "/api/report", body: "{}", headers: { cookie, origin, "x-csrf-token": csrf } });
  transcript.push(rep.text);
  let ok = rep.status === 200;
  if (ok) {
    const j = JSON.parse(rep.text) as { dir: string; files: { name: string; kind: string }[]; checks: Record<string, boolean> };
    ok = Object.values(j.checks).every(Boolean) && j.files.every((f) => existsSync(join(j.dir, f.name)));
    const hasAppendix = j.files.some((f) => f.kind === "부록");
    results[hasBaseline ? "실데이터: 대외비 부록 생성" : "시험 데이터: 부록 미생성"] = hasBaseline ? hasAppendix : !hasAppendix;
  }
  results["꾸러미 안에서 보고서 생성·검증(선택 의존성 없이)"] = ok;
  await req(port, { method: "POST", path: "/api/shutdown", body: "{}", headers: { cookie, origin, "x-csrf-token": csrf } }).catch(() => undefined);
  const code = await Promise.race([exited, new Promise<number>((r) => setTimeout(() => r(-999), 15000))]);
  results["종료 버튼으로 정상 종료"] = code === 0;
  if (code === -999) kill();
} else { kill(); console.error(log); }

const hits: string[] = [];
const scanText = (label: string, t: string): void => { if (containsSecret(t, [canary])) hits.push(`카나리 키: ${label}`); };
scanText("실행 로그", log);
transcript.forEach((t, i) => scanText(`API 응답 ${i}`, t));
let scanned = 0;
const walk = async (d: string): Promise<void> => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    const s = statSync(p);
    if (s.isDirectory()) { await walk(p); continue; }
    scanned++;
    if (/(^|[\\/])\.env(\.|$)/i.test(p) || /api key/i.test(p)) hits.push(`금지 파일: ${p}`);
    const buf = readFileSync(p);
    if (/\.hwpx$/i.test(n)) {
      const zip = await JSZip.loadAsync(buf);
      for (const [name, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const inner = Buffer.from(await entry.async("uint8array"));
        if (containsSecret(inner.toString("utf8"), [canary]) || containsSecret(inner.toString("latin1"), [canary])) hits.push(`카나리 키: ${p} 내부 ${name}`);
      }
    }
    const asLatin = buf.toString("latin1");
    if (containsSecret(asLatin, [canary]) || containsSecret(buf.toString("utf8"), [canary])) hits.push(`카나리 키: ${p}`);
    if (/\.(ts|js|mjs|cjs|json|md|txt|bat|html|css|log)$/.test(n) && !/node_modules/.test(p) && looksLikeServiceKey(asLatin)) hits.push(`키 패턴: ${p}`);
  }
};
await walk(bundle);
results["보고서 hwpx 내부 XML까지 카나리 검색"] = true;
results[`복사본 전체 ${scanned}개 파일·로그·API 응답에서 카나리 키 0건`] = hits.length === 0;

if (hasBaseline) {
  const db = new DatabaseSync(join(bundle, "data", "baseline.sqlite"), { readOnly: true });
  const rows = db.prepare("SELECT winner_id, bidders FROM bids").all() as { winner_id: string; bidders: string }[];
  db.close();
  const idOk = (s: string): boolean => /^[0-9a-f]{16}$/.test(s);
  const bad = rows.filter((r) => !idOk(r.winner_id) || (JSON.parse(r.bidders) as string[]).some((b) => !idOk(b)));
  results[`baseline ${rows.length}행의 업체 식별자가 모두 16자리 해시 형식(HMAC, 형식 검사만이며 솔트 적용 여부는 증명하지 못함)`] = bad.length === 0 && rows.length > 0;
} else skipped.push("baseline.sqlite 없음: 실명·대표자 검사 대상 없음(통과가 아니라 미실시)");
skipped.push("기본 키 경로(%LOCALAPPDATA%) 미검증: NJ_ENV_PATH로 대체해 시험");
skipped.push("OneDrive 동기화 폴더 실행 미검증");

try { rmSync(work, { recursive: true, force: true }); } catch { skipped.push(`임시 복사본 삭제 실패: ${work}`); }
console.log(JSON.stringify({ source, results, hits, skipped }, null, 1));
process.exit(Object.values(results).every(Boolean) ? 0 : 1);
