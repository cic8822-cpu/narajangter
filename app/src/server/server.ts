import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, statSync, createReadStream } from "node:fs";
import { join, normalize, extname, resolve, sep, dirname } from "node:path";
import { defaultEnvPath, loadEnvFile } from "../security/envpath.ts";
import { applyFilters, getAnalysis, keywordHit, loadDataset, parseFilters, KEYWORDS, type Dataset } from "./state.ts";
import { simulateNullAsync } from "../analysis/simulate.ts";
import { isCompetitive, NORMAL_REASONS } from "../analysis/types.ts";
import { maskSecrets } from "../security/mask.ts";
import { buildReports } from "../report/build.ts";

export interface ServerOptions { appDir: string; dataDir?: string; port?: number; idleMs?: number; envPath?: string; reportsDir?: string }
export interface RunningServer { url: string; port: number; token: string; csrf: string; reused: boolean; close: () => Promise<void> }

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".hwpx": "application/octet-stream" };
const FIXED_NOTICE = "통계적 이상 패턴이며 위법 여부를 뜻하지 않는다";

interface Lock { port: number; pid: number; token: string; nonce: string }
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function normalizeKeyInput(raw: string): string {
  let k = raw.trim().replace(/^["']|["']$/g, "");
  k = k.replace(/^serviceKey\s*=\s*/i, "").replace(/^NARA_SERVICE_KEY\s*=\s*/i, "");
  return k.trim();
}

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "cross-origin-opener-policy": "same-origin",
};

export async function startServer(o: ServerOptions): Promise<RunningServer> {
  const dataDir = o.dataDir ?? join(o.appDir, "data");
  const reportsDir = o.reportsDir ?? join(o.appDir, "reports");
  const envPath = o.envPath ?? defaultEnvPath();
  loadEnvFile(envPath);
  mkdirSync(dataDir, { recursive: true });
  const lockPath = join(dataDir, "server.lock");
  if (existsSync(lockPath)) {
    try {
      const l = JSON.parse(readFileSync(lockPath, "utf8")) as Lock;
      if (alive(l.pid)) {
        const ok = (await fetch(`http://127.0.0.1:${l.port}/healthz`).then((r) => r.text()).catch(() => "")) === `nj-ok:${l.nonce}`;
        if (ok) return { url: `http://127.0.0.1:${l.port}/?t=${l.token}`, port: l.port, token: l.token, csrf: "", reused: true, close: async () => {} };
      }
    } catch { /* 잠금 파일 손상: 새로 시작 */ }
    rmSync(lockPath, { force: true });
  }

  const dataset: Dataset = loadDataset(dataDir);
  const token = randomBytes(24).toString("hex");
  const nonce = randomBytes(8).toString("hex");
  const sessions = new Set<string>();
  const csrf = randomBytes(24).toString("hex");
  let port = 0;
  let lastHit = Date.now();
  let simRunning = false;
  const publicDir = join(o.appDir, "public");

  const json = (res: http.ServerResponse, code: number, body: unknown): void => {
    res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const readBody = (req: http.IncomingMessage): Promise<string> => new Promise((ok, fail) => {
    let s = "";
    req.on("data", (c: Buffer) => { s += c.toString("utf8"); if (s.length > 1e6) { fail(new Error("too large")); req.destroy(); } });
    req.on("end", () => ok(s));
    req.on("error", fail);
  });

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const host = req.headers.host ?? "";
    if (host !== `127.0.0.1:${port}`) { res.writeHead(421); res.end("Misdirected Request"); return; }
    let url: URL;
    try { url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`); decodeURIComponent(url.pathname); } catch { res.writeHead(400, { "content-type": "text/plain; charset=utf-8" }); res.end("잘못된 요청"); return; }
    if (url.pathname === "/healthz") { res.writeHead(200); res.end(`nj-ok:${nonce}`); return; }

    const cookieName = `nj_s_${port}`;
    const cookie = (req.headers.cookie ?? "").split(";").map((c) => c.trim()).find((c) => c.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1) ?? "";
    const authed = sessions.has(cookie);
    if (!authed) {
      if (req.method === "GET" && url.pathname === "/" && safeEq(url.searchParams.get("t") ?? "", token)) {
        const sid = randomBytes(24).toString("hex");
        sessions.add(sid);
        if (sessions.size > 100) sessions.delete(sessions.values().next().value as string);
        res.writeHead(302, { "set-cookie": `${cookieName}=${sid}; HttpOnly; SameSite=Strict; Path=/`, location: "/" });
        res.end();
        return;
      }
      res.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
      res.end("접근 토큰이 필요합니다. 프로그램이 안내한 주소로 접속하세요.");
      return;
    }
    lastHit = Date.now();
    const write = !["GET", "HEAD"].includes(req.method ?? "GET");
    if (write) {
      const site = req.headers["sec-fetch-site"];
      if (site !== undefined && site !== "same-origin") { json(res, 403, { error: "같은 출처의 요청만 허용됩니다" }); return; }
      const origin = req.headers.origin;
      if (origin !== `http://127.0.0.1:${port}` || !safeEq(String(req.headers["x-csrf-token"] ?? ""), csrf)) { json(res, 403, { error: "Origin 또는 CSRF 토큰이 올바르지 않습니다" }); return; }
    }

    const p = url.pathname;
    try {
      if (p === "/api/session") return json(res, 200, { csrf });
      if (p === "/api/status") {
        const a = dataset.analysis;
        return json(res, 200, {
          dataKind: dataset.kind, count: dataset.count, hash: dataset.hash, from: dataset.from, to: dataset.to, loadedAt: dataset.loadedAt,
          thresholdVersion: a?.config.thresholdVersion ?? "임계값 v1", notice: FIXED_NOTICE, keywords: KEYWORDS, scope: "나라장터 등록 기준",
          banner: dataset.kind === "test" ? "시험 데이터(합성) — 실제 계약 정보가 아닙니다" : undefined,
        });
      }
      if (p === "/api/filters") {
        const bids = dataset.bids;
        return json(res, 200, { methods: [...new Set(bids.map((b) => b.method))].sort(), regions: [...new Set(bids.map((b) => b.region))].sort() });
      }
      if (p === "/api/overview") {
        const f = parseFilters(url.searchParams);
        const rows = applyFilters(dataset.bids, f);
        const comp = rows.filter((b) => isCompetitive(b.method) && b.winnerRate !== undefined);
        const tally = (key: (b: typeof rows[number]) => string) => {
          const m = new Map<string, { count: number; amount: number }>();
          for (const b of rows) { const v = m.get(key(b)) ?? { count: 0, amount: 0 }; v.count++; v.amount += b.amount; m.set(key(b), v); }
          return [...m.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => a.key.localeCompare(b.key));
        };
        const outsideScope = (f.from && f.from < dataset.from) || (f.to && f.to > dataset.to);
        return json(res, 200, {
          kpi: { count: rows.length, amount: rows.reduce((s, b) => s + b.amount, 0), firms: new Set(rows.map((b) => b.winnerId)).size, avgRate: comp.length ? comp.reduce((s, b) => s + b.winnerRate!, 0) / comp.length : null, avgRateBasis: "경쟁입찰 한정" },
          byRegion: tally((b) => b.region), byMethod: tally((b) => b.method), bySchoolYear: tally((b) => String(b.schoolYear)),
          warning: outsideScope ? "선택한 기간이 수집 범위를 벗어납니다. 범위 밖은 집계되지 않으며 증분 수집이 필요합니다(API 키 필요)." : undefined,
        });
      }
      if (p === "/api/contracts") {
        const f = parseFilters(url.searchParams);
        const rows = applyFilters(dataset.bids, f);
        const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
        const size = Math.min(200, Math.max(1, Number(url.searchParams.get("size") ?? 50)));
        return json(res, 200, { total: rows.length, page, size, rows: rows.slice((page - 1) * size, page * size).map((b) => ({ id: b.id, date: b.date, title: b.title, region: b.region, sigungu: b.sigungu, agencyType: b.agencyType, method: b.method, amount: b.amount, winnerId: b.winnerId, winnerRate: b.winnerRate ?? null, bidders: b.bidders.length, keywordHit: keywordHit(b, f.extraKeywords) })) });
      }
      if (p === "/api/firms") {
        const f = parseFilters(url.searchParams);
        const rows = applyFilters(dataset.bids, f);
        const m = new Map<string, { count: number; amount: number; rates: number[]; regions: Set<string>; years: Map<number, number> }>();
        for (const b of rows) {
          const v = m.get(b.winnerId) ?? { count: 0, amount: 0, rates: [], regions: new Set<string>(), years: new Map<number, number>() };
          v.count++; v.amount += b.amount; if (isCompetitive(b.method) && b.winnerRate !== undefined) v.rates.push(b.winnerRate);
          v.regions.add(b.region); v.years.set(b.schoolYear, (v.years.get(b.schoolYear) ?? 0) + 1); m.set(b.winnerId, v);
        }
        return json(res, 200, { rows: [...m.entries()].map(([id, v]) => ({ firmId: id, count: v.count, amount: v.amount, avgRate: v.rates.length ? v.rates.reduce((s, x) => s + x, 0) / v.rates.length : null, regions: [...v.regions].sort(), byYear: Object.fromEntries([...v.years.entries()].sort((a, b) => a[0] - b[0])) })).sort((a, b) => b.count - a.count) });
      }
      if (p === "/api/patterns") {
        const a = getAnalysis(dataset);
        const byRegion = new Map<string, number[]>();
        for (const b of dataset.bids) if (!b.cancelled && isCompetitive(b.method) && b.winnerRate !== undefined) byRegion.set(b.region, [...(byRegion.get(b.region) ?? []), b.winnerRate]);
        return json(res, 200, {
          config: a.config, gradeCounts: a.gradeCounts, caseRates: a.caseRates, excluded: a.excluded, notes: a.notes, reasons: NORMAL_REASONS, notice: FIXED_NOTICE,
          firms: a.firms.filter((x) => x.grade !== "비발동" && x.grade !== "표본부족").sort((x, y) => y.firedGroups - x.firedGroups || x.firmId.localeCompare(y.firmId)),
          i6Structural: a.i6Structural,
          totalFirms: a.firms.length,
          regionRates: [...byRegion.entries()].map(([region, v]) => ({ region, avg: v.reduce((s, x) => s + x, 0) / v.length, n: v.length })).sort((x, y) => x.region.localeCompare(y.region)),
          simulation: dataset.simulation, simProgress: dataset.simProgress,
        });
      }
      if (p === "/api/simulate" && req.method === "POST") {
        if (simRunning) return json(res, 409, { error: "이미 실행 중입니다" });
        const body = JSON.parse((await readBody(req)) || "{}") as { runs?: unknown } | null;
        const want = Number(body?.runs ?? 100);
        if (!Number.isFinite(want)) return json(res, 400, { error: "runs는 숫자여야 합니다" });
        const runs = Math.min(1000, Math.max(20, Math.floor(want)));
        simRunning = true;
        dataset.simProgress = { done: 0, total: runs };
        void simulateNullAsync(dataset.bids, {}, runs, 1, (done) => { dataset.simProgress = { done, total: runs }; })
          .then((r) => { dataset.simulation = r; })
          .catch((e: Error) => { process.stderr.write(`시뮬레이션 실패: ${maskSecrets(e.message)}\n`); dataset.simProgress = undefined; })
          .finally(() => { simRunning = false; });
        return json(res, 202, { started: true, runs });
      }
      if (p === "/api/settings" && req.method === "GET") {
        const has = existsSync(envPath) && /^NARA_SERVICE_KEY\s*=\s*\S+/m.test(readFileSync(envPath, "utf8"));
        return json(res, 200, { keyConfigured: has });
      }
      if (p === "/api/settings/key" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { key?: string };
        const key = normalizeKeyInput(body.key ?? "");
        if (key.length < 16 || /\s/.test(key)) return json(res, 400, { error: "인증키 형식이 올바르지 않습니다(공백 없는 16자 이상)" });
        const old = existsSync(envPath) ? readFileSync(envPath, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("NARA_SERVICE_KEY=")) : [];
        mkdirSync(dirname(envPath), { recursive: true });
        process.env.NARA_SERVICE_KEY = key;
        writeFileSync(envPath, [...old, `NARA_SERVICE_KEY=${key}`].join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
        return json(res, 200, { saved: true });
      }
      if (p === "/api/report" && req.method === "POST") {
        const r = await buildReports({ dataset, outDir: reportsDir });
        return json(res, 200, r);
      }
      if (p === "/api/shutdown" && req.method === "POST") {
        json(res, 200, { bye: true });
        setTimeout(() => void close().then(() => process.exit(0)), 100);
        return;
      }
      if (p.startsWith("/reports/") && req.method === "GET") {
        const f = resolve(reportsDir, normalize(decodeURIComponent(p.slice(9))));
        if (!f.startsWith(resolve(reportsDir) + sep) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.split(sep).pop()!)}` });
        createReadStream(f).pipe(res);
        return;
      }
      if (p.startsWith("/api/")) return json(res, 404, { error: "없는 API" });

      const rel = p === "/" ? "index.html" : p.slice(1);
      const f = resolve(publicDir, normalize(rel));
      if (!f.startsWith(resolve(publicDir) + sep) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404); res.end("Not Found"); return; }
      res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream", "cache-control": "no-store" });
      createReadStream(f).pipe(res);
    } catch (e) {
      const bad = e instanceof SyntaxError;
      if (!bad) process.stderr.write(`요청 처리 오류: ${maskSecrets(String((e as Error).message))}\n`);
      json(res, bad ? 400 : 500, { error: bad ? "잘못된 요청 형식" : "서버 오류" });
    }
  };

  const server = http.createServer((req, res) => { void handler(req, res); });
  const tryListen = (pt: number): Promise<number> => new Promise((ok, fail) => {
    const onError = (e: Error): void => { server.off("listening", onListen); fail(e); };
    const onListen = (): void => { server.off("error", onError); ok((server.address() as { port: number }).port); };
    server.once("error", onError);
    server.once("listening", onListen);
    server.listen(pt, "127.0.0.1");
  });
  const ports = o.port !== undefined ? [o.port] : [...Array.from({ length: 21 }, (_, i) => 17420 + i), 0];
  let lastErr: unknown;
  for (const pt of ports) {
    try { port = await tryListen(pt); lastErr = undefined; break; } catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;
  const myLock = JSON.stringify({ port, pid: process.pid, token, nonce } satisfies Lock);
  try {
    writeFileSync(lockPath, myLock, { flag: "wx" });
  } catch {
    let other: Lock | undefined;
    try { other = JSON.parse(readFileSync(lockPath, "utf8")) as Lock; } catch { /* 손상 */ }
    const live = other && alive(other.pid) && other.pid !== process.pid
      && (await fetch(`http://127.0.0.1:${other.port}/healthz`).then((r) => r.text()).catch(() => "")) === `nj-ok:${other.nonce}`;
    if (live && other) {
      await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
      return { url: `http://127.0.0.1:${other.port}/?t=${other.token}`, port: other.port, token: other.token, csrf: "", reused: true, close: async () => {} };
    }
    writeFileSync(lockPath, myLock);
  }

  const idleMs = o.idleMs ?? 30 * 60 * 1000;
  const timer = setInterval(() => { if (Date.now() - lastHit > idleMs) void close().then(() => process.exit(0)); }, Math.min(idleMs, 30000));
  timer.unref();

  async function close(): Promise<void> {
    clearInterval(timer);
    rmSync(lockPath, { force: true });
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
  }
  return { url: `http://127.0.0.1:${port}/?t=${token}`, port, token, csrf, reused: false, close };
}
