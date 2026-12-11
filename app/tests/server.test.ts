import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import net from "node:net";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, normalizeKeyInput, type RunningServer } from "../src/server/server.ts";

let tmp: string;
let srv: RunningServer;
let cookie = "";
let csrf = "";

function req(port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: unknown; host?: string }): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((ok, fail) => {
    const data = o.body === undefined ? undefined : JSON.stringify(o.body);
    const r = http.request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: { host: o.host ?? `127.0.0.1:${port}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...o.headers } }, (res) => {
      let t = "";
      res.on("data", (c: Buffer) => (t += c.toString("utf8")));
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on("error", fail);
    if (data) r.write(data);
    r.end();
  });
}
const authed = (extra: Record<string, string> = {}) => ({ cookie, ...extra });
const write = (port: number, path: string, body: unknown, over: Record<string, string> = {}) =>
  req(port, { method: "POST", path, body, headers: authed({ origin: `http://127.0.0.1:${port}`, "x-csrf-token": csrf, ...over }) });

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "nj-srv-"));
  srv = await startServer({ appDir: process.cwd(), dataDir: join(tmp, "data"), reportsDir: join(tmp, "reports"), envPath: join(tmp, ".env"), idleMs: 3600000 });
  const first = await req(srv.port, { path: `/?t=${srv.token}` });
  cookie = String(first.headers["set-cookie"]).split(";")[0]!;
  csrf = (JSON.parse((await req(srv.port, { path: "/api/session", headers: authed() })).text) as { csrf: string }).csrf;
}, 120000);
afterAll(async () => { await srv.close(); rmSync(tmp, { recursive: true, force: true }); });

describe("서버 방어", () => {
  it("127.0.0.1에만 바인딩된다", () => {
    expect(srv.url.startsWith("http://127.0.0.1:")).toBe(true);
    expect(srv.url).not.toContain("localhost");
  });
  it("잘못된 Host 헤더는 거부(DNS rebinding 방어)", async () => {
    for (const host of ["evil.example.com", `localhost:${srv.port}`, "127.0.0.1:1"]) expect((await req(srv.port, { path: "/api/status", host, headers: authed() })).status).toBe(421);
  });
  it("토큰 쿠키가 없으면 401, 잘못된 토큰도 401, 올바른 토큰은 SameSite=Strict 쿠키로 전환", async () => {
    expect((await req(srv.port, { path: "/api/status" })).status).toBe(401);
    expect((await req(srv.port, { path: "/?t=wrong" })).status).toBe(401);
    const ok = await req(srv.port, { path: `/?t=${srv.token}` });
    expect(ok.status).toBe(302);
    expect(String(ok.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Strict/);
    expect((await req(srv.port, { path: "/api/status", headers: authed() })).status).toBe(200);
  });
  it("쓰기 요청: CSRF 토큰 없음·틀림·Origin 불일치는 403, 정상은 통과", async () => {
    const body = { key: "x" };
    expect((await req(srv.port, { method: "POST", path: "/api/settings/key", body, headers: authed({ origin: `http://127.0.0.1:${srv.port}` }) })).status).toBe(403);
    expect((await write(srv.port, "/api/settings/key", body, { "x-csrf-token": "bad" })).status).toBe(403);
    expect((await write(srv.port, "/api/settings/key", body, { origin: "http://evil.example.com" })).status).toBe(403);
    expect((await req(srv.port, { method: "POST", path: "/api/settings/key", body, headers: authed({ "x-csrf-token": csrf }) })).status).toBe(403);
    expect((await write(srv.port, "/api/settings/key", body)).status).toBe(400);
  });
  it("경로 탈출 시도는 404", async () => {
    for (const p of ["/..%2f..%2fpackage.json", "/%2e%2e/package.json", "/reports/..%2f..%2fpackage.json"]) expect((await req(srv.port, { path: p, headers: authed() })).status).toBe(404);
  });
  it("두 번째 실행은 새 서버를 띄우지 않고 기존 주소를 돌려준다", async () => {
    const second = await startServer({ appDir: process.cwd(), dataDir: join(tmp, "data"), reportsDir: join(tmp, "reports"), envPath: join(tmp, ".env") });
    expect(second.reused).toBe(true);
    expect(second.port).toBe(srv.port);
  });
  it("기본 포트가 점유돼 있어도 다른 빈 포트를 고른다", async () => {
    const blockers: net.Server[] = [];
    for (let p = 17420; p <= 17440; p++) { const b = net.createServer(); await new Promise<void>((r) => { b.once("error", () => r()); b.listen(p, "127.0.0.1", () => { blockers.push(b); r(); }); }); }
    const dir = mkdtempSync(join(tmpdir(), "nj-srv2-"));
    const other = await startServer({ appDir: process.cwd(), dataDir: dir, envPath: join(dir, ".env"), reportsDir: join(dir, "r") });
    expect(other.port).toBeGreaterThan(0);
    expect(other.port < 17420 || other.port > 17440).toBe(true);
    await other.close();
    blockers.forEach((b) => b.close());
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("보안 헤더·세션·입력 검증", () => {
  it("모든 응답에 CSP·nosniff·frame 차단 헤더가 있다", async () => {
    for (const path of ["/", "/api/status", "/healthz"]) {
      const r = await req(srv.port, { path, headers: authed() });
      expect(String(r.headers["content-security-policy"])).toContain("default-src 'self'");
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      expect(r.headers["x-frame-options"]).toBe("DENY");
    }
  });
  it("쿠키는 포트별 이름이며 값은 URL 토큰과 다른 세션 ID다", async () => {
    const r = await req(srv.port, { path: `/?t=${srv.token}` });
    const sc = String(r.headers["set-cookie"]);
    expect(sc.startsWith(`nj_s_${srv.port}=`)).toBe(true);
    expect(sc).not.toContain(srv.token);
    const forged = await req(srv.port, { path: "/api/status", headers: { cookie: `nj_s_${srv.port}=${srv.token}` } });
    expect(forged.status).toBe(401);
  });
  it("잘못된 %, 깨진 JSON, 잘못된 runs는 400이며 내부 정보를 노출하지 않는다", async () => {
    const bad = await req(srv.port, { path: "/%E0%A4%A", headers: authed() });
    expect(bad.status).toBe(400);
    expect(bad.text).not.toMatch(/URI malformed|Unexpected|position/);
    const broken = await new Promise<{ status: number; text: string }>((ok) => {
      const r = http.request({ host: "127.0.0.1", port: srv.port, method: "POST", path: "/api/settings/key", headers: { host: `127.0.0.1:${srv.port}`, cookie, origin: `http://127.0.0.1:${srv.port}`, "x-csrf-token": csrf, "content-type": "application/json" } }, (res) => { let t = ""; res.on("data", (c: Buffer) => (t += c)); res.on("end", () => ok({ status: res.statusCode ?? 0, text: t })); });
      r.write("{깨진"); r.end();
    });
    expect(broken.status).toBe(400);
    expect(broken.text).not.toMatch(/Unexpected|position|JSON/);
    expect((await write(srv.port, "/api/simulate", { runs: "abc" })).status).toBe(400);
  });
  it("Sec-Fetch-Site가 same-origin이 아니면 쓰기를 거부한다", async () => {
    expect((await write(srv.port, "/api/settings/key", { key: "x" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });
  it("/healthz는 이 앱의 nonce만 돌려준다", async () => {
    expect((await req(srv.port, { path: "/healthz" })).text).toMatch(/^nj-ok:[0-9a-f]{16}$/);
  });
});

describe("키 처리", () => {
  const KEY = "AbCdEf0123456789+/xyz==";
  it("입력 정규화: 따옴표·접두어·공백 제거", () => {
    expect(normalizeKeyInput(`  "serviceKey=${KEY}"  `)).toBe(KEY);
    expect(normalizeKeyInput(`NARA_SERVICE_KEY=${KEY}`)).toBe(KEY);
  });
  it("저장만 받고 어떤 응답에도 되돌려주지 않는다", async () => {
    const r = await write(srv.port, "/api/settings/key", { key: KEY });
    expect(r.status).toBe(200);
    expect(r.text).not.toContain("AbCdEf");
    expect(readFileSync(join(tmp, ".env"), "utf8")).toContain(`NARA_SERVICE_KEY=${KEY}`);
    const s = await req(srv.port, { path: "/api/settings", headers: authed() });
    expect(JSON.parse(s.text)).toEqual({ keyConfigured: true });
    for (const p of ["/api/status", "/api/patterns", "/api/overview", "/api/contracts", "/api/firms", "/api/filters"]) {
      const t = (await req(srv.port, { path: p, headers: authed() })).text;
      expect(t).not.toContain("AbCdEf0123");
      expect(t).not.toContain(encodeURIComponent(KEY));
    }
    expect((await write(srv.port, "/api/settings/key", { key: "짧음" })).status).toBe(400);
  });
});

describe("조회 API와 필터", () => {
  const get = async (p: string) => JSON.parse((await req(srv.port, { path: p, headers: authed() })).text);
  it("시험 데이터 배너와 고정 문구", async () => {
    const s = await get("/api/status");
    expect(s.dataKind).toBe("test");
    expect(s.banner).toContain("시험 데이터");
    expect(s.notice).toBe("통계적 이상 패턴이며 위법 여부를 뜻하지 않는다");
  });
  it("계약방법·지역 복수 선택, 기간, 제목, 키워드 필터", async () => {
    const all = await get("/api/overview");
    const meta = await get("/api/filters");
    expect(meta.methods.length).toBeGreaterThanOrEqual(2);
    const two = await get(`/api/overview?methods=${encodeURIComponent(meta.methods.join(","))}&regions=${encodeURIComponent(meta.regions.slice(0, 2).join(","))}`);
    expect(two.kpi.count).toBeLessThan(all.kpi.count);
    expect(two.byRegion.length).toBe(2);
    const one = await get(`/api/overview?methods=${encodeURIComponent(meta.methods[0])}`);
    const both = await get(`/api/overview?methods=${encodeURIComponent(meta.methods.slice(0, 2).join(","))}`);
    expect(both.kpi.count).toBeGreaterThan(one.kpi.count);
    const ranged = await get("/api/overview?from=2024-01-01&to=2024-12-31");
    expect(ranged.kpi.count).toBeGreaterThan(0);
    expect(ranged.kpi.count).toBeLessThan(all.kpi.count);
    const titled = await get(`/api/contracts?q=${encodeURIComponent("체육복")}&size=200`);
    expect(titled.rows.length).toBeGreaterThan(0);
    expect(titled.rows.every((r: { title: string }) => r.title.includes("체육복"))).toBe(true);
    const kw = await get(`/api/contracts?keywordOnly=1&size=5`);
    expect(kw.rows.every((r: { keywordHit: boolean }) => r.keywordHit)).toBe(true);
    const outside = await get("/api/overview?from=1999-01-01");
    expect(outside.warning).toContain("수집 범위");
  });
  it("평균 낙찰률은 경쟁입찰 건만 대상으로 한다", async () => {
    const neg = await get(`/api/overview?methods=${encodeURIComponent("수의계약")}`);
    expect(neg.kpi.avgRate).toBeNull();
    expect(neg.kpi.avgRateBasis).toBe("경쟁입찰 한정");
  });
  it("패턴 API: 등급 분포·분모·정상 사유·제외 건수·시도별 낙찰률 제공", async () => {
    const p = await get("/api/patterns");
    expect(Object.keys(p.gradeCounts).length).toBe(6);
    expect(p.reasons.I1).toBeTruthy();
    expect(p.regionRates.length).toBeGreaterThan(1);
    expect(p.excluded).toHaveProperty("smallCohort");
    const top = p.firms.find((f: { grade: string }) => f.grade === "중점 검토 후보" || f.grade === "우선 검토");
    expect(top).toBeDefined();
    expect(top.gradeLabel).toMatch(/^\d\/\d$/);
    expect(top.firedGroups).toBeGreaterThanOrEqual(2);
    expect(p.i6Structural).toHaveProperty("evaluated");
    expect(p.firms.every((f: { grade: string }) => !["비발동", "표본부족"].includes(f.grade))).toBe(true);
  });
});

describe("보고서 생성 API", () => {
  it("시험 데이터로 상세·요약·스냅샷을 만들고 자동 검증을 모두 통과, 실명 부록은 만들지 않는다", async () => {
    const r = await write(srv.port, "/api/report", {});
    expect(r.status).toBe(200);
    const j = JSON.parse(r.text) as { dir: string; files: { name: string; kind: string }[]; checks: Record<string, boolean>; note?: string };
    expect(Object.values(j.checks).every(Boolean)).toBe(true);
    expect(j.files.map((f) => f.kind).sort()).toEqual(["상세", "스냅샷", "요약"]);
    expect(j.files.some((f) => f.kind === "부록")).toBe(false);
    expect(j.note).toContain("실명");
    const snap0 = JSON.parse(readFileSync(join(j.dir, "스냅샷.json"), "utf8"));
    expect(snap0.시뮬레이션.runs).toBeGreaterThanOrEqual(50);
    for (const f of j.files) expect(existsSync(join(j.dir, f.name))).toBe(true);
    const dl = await req(srv.port, { path: `/reports/${encodeURIComponent(j.dir.split(/[\\/]/).pop()!)}/${encodeURIComponent("상세보고서.hwpx")}`, headers: authed() });
    expect(dl.status).toBe(200);
    const snap = JSON.parse(readFileSync(join(j.dir, "스냅샷.json"), "utf8"));
    expect(snap.기준데이터셋해시).toMatch(/^[0-9a-f]{64}$/);
    expect(snap.임계값버전).toBe("임계값 v1");
    expect(Array.isArray(snap.집단별임계수치)).toBe(true);
  }, 120000);
  it("종료 API는 CSRF 없이는 거부된다", async () => {
    expect((await req(srv.port, { method: "POST", path: "/api/shutdown", headers: authed() })).status).toBe(403);
  });
});
