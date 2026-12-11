import { markdownToHwpx, parse, validateHwpx } from "kordoc";
import { createHash } from "node:crypto";
import { hashString, mulberry32, shuffle } from "../analysis/rng.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAnalysis, type Dataset } from "../server/state.ts";
import { GRADES, isCompetitive, NORMAL_REASONS, type AnalysisResult, type Bid, type FirmResult, type IndicatorId } from "../analysis/types.ts";
import { barChartPng } from "./chart.ts";
import { simulateNullAsync } from "../analysis/simulate.ts";

export const FIXED_NOTICE = "통계적 이상 패턴이며 위법 여부를 뜻하지 않는다";
export const SCOPE_NOTICE = "본 결과는 나라장터에 공개된 계약에 한정되며 전국 교복 시장 전체를 대표하지 않는다.";
const FORBIDDEN = ["담합 의심", "정밀 검토 필요", "담합이다", "담합으로 판단"];
const MIN_REGION_FIRMS = 6;

export interface ReportResult { dir: string; files: { name: string; kind: "상세" | "요약" | "부록" | "스냅샷"; bytes: number }[]; checks: Record<string, boolean>; note?: string }

export function anonCode(i: number): string {
  let n = i, s = "";
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return `${s}업체`;
}

const won = (a: number): string => (a >= 1e8 ? `${(a / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}억원` : "1억원 미만");
const cnt = (n: number): string => (n < 5 ? "5건 미만" : n.toLocaleString("ko-KR"));
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

interface FirmView { code: string; r: FirmResult; sido: string }

/** 개별 표기 대상 선정: 주 활동 시·도의 업체가 MIN_REGION_FIRMS 미만이면 재식별 위험이 커서 시장 단위 요약으로만 서술한다. */
export function selectFirms(bids: Bid[], a: AnalysisResult, seed = ""): { listed: FirmView[]; suppressed: number } {
  const regionFirms = new Map<string, Set<string>>();
  const firmRegion = new Map<string, Map<string, number>>();
  for (const b of bids) {
    for (const f of new Set([b.winnerId, ...b.bidders])) {
      const s = regionFirms.get(b.region) ?? new Set<string>(); s.add(f); regionFirms.set(b.region, s);
      const m = firmRegion.get(f) ?? new Map<string, number>(); m.set(b.region, (m.get(b.region) ?? 0) + 1); firmRegion.set(f, m);
    }
  }
  const flagged = a.firms.filter((f) => ["중점 검토 후보", "우선 검토"].includes(f.grade));
  const listed: FirmView[] = [];
  let suppressed = 0;
  for (const r of flagged) {
    const top = [...(firmRegion.get(r.firmId) ?? new Map()).entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
    if ((regionFirms.get(top)?.size ?? 0) < MIN_REGION_FIRMS) { suppressed++; continue; }
    listed.push({ code: "", r, sido: top });
  }
  const order = shuffle(listed.map((_, i) => i), mulberry32(hashString(seed)));
  order.forEach((idx, code) => { listed[idx]!.code = anonCode(code); });
  listed.sort((x, y) => GRADES.indexOf(x.r.grade) - GRADES.indexOf(y.r.grade) || x.code.length - y.code.length || x.code.localeCompare(y.code));
  return { listed, suppressed };
}

function firedList(r: FirmResult): string {
  return (Object.keys(r.indicators) as IndicatorId[]).filter((i) => r.indicators[i].status === "발동").join(", ") || "-";
}

export function composeMain(d: Dataset, a: AnalysisResult, sel: ReturnType<typeof selectFirms>): string {
  const bids = d.bids.filter((b) => !b.cancelled);
  const test = d.kind === "test";
  const comp = bids.filter((b) => isCompetitive(b.method) && b.winnerRate !== undefined);
  const flagged = a.gradeCounts["중점 검토 후보"] + a.gradeCounts["우선 검토"];
  const years = [...new Set(bids.map((b) => b.schoolYear))].sort();
  const byYear = years.map((y) => bids.filter((b) => b.schoolYear === y));
  const byMethod = [...new Set(bids.map((b) => b.method))].map((m) => ({ m, n: bids.filter((b) => b.method === m).length, amt: bids.filter((b) => b.method === m).reduce((s, b) => s + b.amount, 0) }));
  const sim = d.simulation;
  const smallRate = a.caseRates.I6.rate;
  const L: string[] = [];
  L.push("# 교복 계약 입찰 패턴 검토 지표 조사 보고서", "");
  L.push(`> 나라장터 등록 교복 계약 ${bids.length.toLocaleString("ko-KR")}건을 대상으로 통계적 이상 패턴을 보이는 업체 ${flagged}곳(중점·우선)을 추가 검토 후보로 제시하고, 정책 수립에 필요한 근거를 확보하고자 함`, "");
  if (test) L.push("**시험 데이터(합성)로 생성한 문서이며 실제 계약 정보가 아니다.**", "");
  L.push("## 1. 조사 개요", "");
  L.push(`- 조사 범위: 나라장터 등록 기준, 계약체결일 ${d.from} ~ ${d.to}, 계약 ${bids.length.toLocaleString("ko-KR")}건`);
  L.push(`- 데이터 기준일: ${d.to} / 기준 데이터셋 해시: ${d.hash.slice(0, 16)}… / ${a.config.thresholdVersion}`);
  L.push("- 방법: 업체(사업자번호 기준) 단위로 6개 지표(I1~I6)를 건 단위로 판정해 업체별 발동 비율을 이항검정과 다중검정 보정(Benjamini-Hochberg)으로 평가하고, 발동한 그룹 수를 적용 가능한 그룹 수로 나누어 등급을 매긴다.");
  L.push(`- ${SCOPE_NOTICE}`);
  L.push(`- 한계 1: 지표는 자체 정의 지표이며 공식 기준으로 확인되지 않았다. ${FIXED_NOTICE}.`);
  L.push("- 한계 2: 지표 발동률 5%는 담합 확률이 아니다. 담합이 없고 지표가 독립이라는 이론상 값은 하한이며, 지표 간 상관과 소규모 지역 시장의 구조적 동조가 있으면 더 높다.");
  L.push(`- 한계 3: ${sim ? `무작위 응찰·낙찰 세계를 ${sim.runs}회 시뮬레이션해 비교했다. ${sim.statement}` : "무작위 세계 시뮬레이션은 이번 생성에 포함되지 않았다."}`);
  L.push("- 한계 4: 비교 집단 전체가 같은 방식으로 움직인 시장은 상대 기준으로 탐지할 수 없다.", "");
  L.push("## 2. 계약체결 및 업체 현황", "");
  L.push(`| 구분 | 값 |`, `|---|---:|`, `| 계약 건수 | ${bids.length.toLocaleString("ko-KR")}건 |`, `| 계약 금액 합계 | ${won(bids.reduce((s, b) => s + b.amount, 0))} |`, `| 낙찰 업체 수 | ${new Set(bids.map((b) => b.winnerId)).size}곳 |`, `| 평균 낙찰률(경쟁입찰 한정) | ${comp.length ? (comp.reduce((s, b) => s + b.winnerRate!, 0) / comp.length).toFixed(2) : "-"}% |`, "");
  L.push("![학년도별 계약 건수](chart1.png)", "");
  L.push("| 학년도 | 계약 건수 | 계약 금액 |", "|---|---:|---:|", ...years.map((y, i) => `| ${y} | ${cnt(byYear[i]!.length)} | ${won(byYear[i]!.reduce((s, b) => s + b.amount, 0))} |`), "");
  L.push("| 계약방법 | 건수 | 금액 |", "|---|---:|---:|", ...byMethod.map((x) => `| ${x.m} | ${cnt(x.n)} | ${won(x.amt)} |`), "");
  L.push("## 3. 입찰 패턴 검토 지표 분석", "");
  L.push("| 등급 | 업체 수 | 의미 |", "|---|---:|---|", `| 중점 검토 후보 | ${a.gradeCounts["중점 검토 후보"]} | 적용 가능한 모든 그룹에서 발동 |`, `| 우선 검토 | ${a.gradeCounts["우선 검토"]} | 3개 그룹 중 2개에서 발동 |`, `| 참고(후보 아님) | ${a.gradeCounts["참고"]} | 1개 그룹에서만 발동, 후보 목록에 넣지 않음 |`, `| 비발동·표본부족·등급 없음 | ${a.gradeCounts["비발동"] + a.gradeCounts["표본부족"] + a.gradeCounts["등급 없음(지표만 나열)"]} | 등급 산정 제외 또는 해당 없음 |`, "");
  L.push("![지표별 발동률](chart2.png)", "");
  L.push("| 지표 | 평가 단위 수 | 발동 | 발동률 |", "|---|---:|---:|---:|", ...(["I1", "I2", "I3", "I4", "I5", "I6"] as const).map((i) => `| ${i} | ${a.caseRates[i].evaluated} | ${a.caseRates[i].fired} | ${pct(a.caseRates[i].rate)} |`), "");
  if (sel.listed.length) {
    L.push("업체는 익명 코드로 표시하며, 시·도는 광역 단위만 쓴다. 정상일 수 있는 사유는 표 아래에 둔다.", "");
    L.push("| 코드 | 주 활동 시·도 | 등급 | 발동 그룹/적용 그룹 | 발동 지표 |", "|---|---|---|---:|---|", ...sel.listed.map((x) => `| ${x.code} | ${x.sido} | ${x.r.grade} | ${x.r.gradeLabel} | ${firedList(x.r)} |`), "");
  } else L.push("개별 표기 대상 업체가 없다.", "");
  if (sel.suppressed) L.push(`주 활동 시·도의 업체가 ${MIN_REGION_FIRMS - 1}곳 이하인 소규모 시장의 후보 업체 ${sel.suppressed}곳은 재식별 위험 때문에 개별 표기를 생략하고 시장 단위 요약으로만 다룬다.`, "");
  L.push("정상일 수 있는 사유:", ...(Object.entries(NORMAL_REASONS) as [IndicatorId, string][]).map(([k, v]) => `- ${k}: ${v}`), "");
  L.push("## 4. 시사점 및 검토 가능한 선택지", "");
  const i6 = `${pct(smallRate)}(${a.caseRates.I6.fired}/${a.caseRates.I6.evaluated}건)`;
  const st = a.i6Structural;
  const stRate = st.evaluated ? st.fired / st.evaluated : 0;
  const stText = st.evaluated ? `${pct(stRate)}(${st.fired}/${st.evaluated}건)` : "해당 건 없음";
  L.push(smallRate >= 0.2 || stRate >= 0.2
    ? `1. 응찰 업체가 ${a.config.smallBidders}곳 이하인 경쟁입찰이 구조적 제약 시장 제외 기준 ${i6}, 제외된 시장 ${stText}로 높은 구간이 있으므로, 공고 방식과 지역 제한 범위가 경쟁 참여에 미치는 영향을 계약 유형별로 점검할 수 있다.`
    : `1. 응찰 업체가 ${a.config.smallBidders}곳 이하인 경쟁입찰은 구조적 제약 시장 제외 기준 ${i6}, 제외된 시장 ${stText}이다. 이 수치만으로 응찰 부족을 단정할 수 없으며, 제외된 얇은 시장은 별도로 확인해야 한다.`);
  L.push(`2. 추가 검토 후보 ${flagged}곳은 판정 대상이 아니므로, 후보 선별 후 계약 구조(학교주관구매 여부, 낙찰하한율, 지역제한)를 확인하는 절차를 먼저 두는 방안이 있다.`);
  L.push(`3. 이 분석은 나라장터 등록 계약 ${bids.length.toLocaleString("ko-KR")}건에 한정되므로, 나라장터 밖 구매 규모를 시·도교육청 자료로 보완해 포괄 범위를 확인하는 방안이 있다.`, "");
  L.push("## 5. 남은 병목과 실무자의 고민", "");
  L.push(`- 표본 5건 미만 업체는 등급에서 제외돼 있어, 계약 건수가 적은 지역 업체의 패턴은 이 방법으로 확인되지 않는다.`);
  L.push(`- 후보로 표시된 업체가 정상 사유로 설명되는지는 계약서와 공고문 단위로 사람이 확인해야 하며, 이 확인 인력과 기한이 다음 병목이다.`);
  L.push(`- 지표 정의와 임계값(${a.config.thresholdVersion})은 공식 기준이 아니므로 실무 기준으로 확정하려면 소관 기관의 검토가 필요하다.`, "");
  L.push("## 6. 참고용으로 집계에서 제외된 건수", "");
  L.push("| 사유 | 건수 |", "|---|---:|", `| 비교 집단 30건 미만(참고용) | ${a.excluded.smallCohort} |`, `| 구조적 제약 시장(시장 10건 미만 또는 업체 4곳 이하) | ${a.excluded.structuralMarket} |`, `| 취소·해지 | ${a.excluded.cancelled} |`, "");
  if (a.notes.length) L.push(...a.notes.map((n) => `- ${n}`), "");
  return L.join("\n");
}

export function composeSummary(d: Dataset, a: AnalysisResult, sel: ReturnType<typeof selectFirms>): string {
  const flagged = a.gradeCounts["중점 검토 후보"] + a.gradeCounts["우선 검토"];
  const total = a.firms.length;
  const L = ["# 교복 계약 입찰 패턴 검토 요약", ""];
  L.push(`> 나라장터 등록 교복 계약 ${d.bids.filter((b) => !b.cancelled).length.toLocaleString("ko-KR")}건 중 통계적 이상 패턴을 보인 업체 ${flagged}곳(중점·우선)을 추가 검토 후보로 제시하고자 함`, "");
  if (d.kind === "test") L.push("**시험 데이터(합성) 문서**", "");
  L.push(`## 추가 검토 후보 ${flagged}곳 (분석 대상 ${total}곳의 ${total ? pct(flagged / total) : "-"})`, "");
  L.push(`중점 검토 후보 ${a.gradeCounts["중점 검토 후보"]}곳, 우선 검토 ${a.gradeCounts["우선 검토"]}곳이다. 참고 ${a.gradeCounts["참고"]}곳은 후보에 포함하지 않았다. 이 수치는 지표 발동 기준이며 담합 확률이 아니다.`, "");
  L.push(`- 기준일 ${d.to}, 데이터셋 해시 ${d.hash.slice(0, 12)}…, ${a.config.thresholdVersion}`, `- ${SCOPE_NOTICE}`, `- 다음 병목: 후보 업체의 정상 사유(학교주관구매, 낙찰하한율, 지역제한) 확인 인력과 기한`, `- ${FIXED_NOTICE}.`);
  if (sel.suppressed) L.push(`- 소규모 시장 후보 ${sel.suppressed}곳은 개별 표기를 생략했다.`);
  return L.join("\n");
}

export function composeAppendix(sel: ReturnType<typeof selectFirms>): string {
  return ["# 대외비 부록: 익명 코드 대응표", "", "**대외비 — 외부 반출·복사 금지**", "", "> 본 문서는 대외비이며 보고서 본문과 별도 보관하고자 함", "", "| 코드 | 업체 식별자 | 등급 | 발동 그룹/적용 그룹 |", "|---|---|---|---:|", ...sel.listed.map((x) => `| ${x.code} | ${x.r.firmId} | ${x.r.grade} | ${x.r.gradeLabel} |`), "", `${FIXED_NOTICE}.`].join("\n");
}

async function toHwpx(md: string, images: Record<string, Uint8Array>, footer: string, header?: string): Promise<{ buf: Buffer; warnings: string[] }> {
  const warnings: string[] = [];
  const out = await markdownToHwpx(md, { gongmun: { preset: "보고서" }, page: { size: "A4", footer, header }, images, warnings });
  return { buf: Buffer.from(out), warnings };
}

export function leakChecks(md: string, d: Dataset): Record<string, boolean> {
  const sigungus = [...new Set(d.bids.map((b) => b.sigungu))].filter((s) => s.length >= 2);
  const firmIds = new Set(d.bids.flatMap((b) => [b.winnerId, ...b.bidders]));
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return {
    금지어없음: !FORBIDDEN.some((w) => md.includes(w)),
    시군구미노출: !sigungus.some((s) => md.includes(s)),
    업체식별자미노출: ![...firmIds].some((f) => f.length >= 3 && new RegExp(`(?<![A-Za-z0-9])${esc(f)}(?![A-Za-z0-9])`).test(md)),
    고정문구포함: md.includes(FIXED_NOTICE),
    포괄범위문구포함: md.includes(SCOPE_NOTICE),
  };
}

export async function buildReports(o: { dataset: Dataset; outDir: string }): Promise<ReportResult> {
  const d = o.dataset;
  const a = getAnalysis(d);
  d.simulation ??= await simulateNullAsync(d.bids, {}, 50, 1);
  const sel = selectFirms(d.bids, a, d.hash);
  const test = d.kind === "test";
  const stamp = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const dir = join(o.outDir, `${stamp}-${d.hash.slice(0, 8)}${test ? "-시험" : ""}`);
  mkdirSync(dir, { recursive: true });
  const years = [...new Set(d.bids.filter((b) => !b.cancelled).map((b) => b.schoolYear))].sort();
  const chart1 = barChartPng(years.map((y) => d.bids.filter((b) => !b.cancelled && b.schoolYear === y).length), years.map(String));
  const ids = ["I1", "I2", "I3", "I4", "I5", "I6"] as const;
  const chart2 = barChartPng(ids.map((i) => Number((a.caseRates[i].rate * 100).toFixed(1))), ids.map((i) => i.slice(1)), { highlight: 5 });
  const images = { "chart1.png": chart1, "chart2.png": chart2 };
  const footer = `${FIXED_NOTICE} · 나라장터 등록 기준${test ? " · 시험 데이터" : ""}`;
  const header = test ? "시험 데이터(합성) — 실제 계약 정보 아님" : undefined;

  const mainMd = composeMain(d, a, sel);
  const sumMd = composeSummary(d, a, sel);
  const files: ReportResult["files"] = [];
  const checks: Record<string, boolean> = {};
  const emit = async (name: string, kind: "상세" | "요약" | "부록", md: string, imgs: Record<string, Uint8Array>): Promise<void> => {
    const { buf } = await toHwpx(md, imgs, kind === "부록" ? `대외비 — ${FIXED_NOTICE}` : footer, header);
    const v = await validateHwpx(buf);
    const r = await parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    checks[`${kind}:validateHwpx`] = v.ok;
    checks[`${kind}:재읽기`] = r.success && r.markdown.length > 50;
    if (r.success && kind !== "부록") for (const [k, v] of Object.entries(leakChecks(r.markdown, d))) if (k !== "포괄범위문구포함" || kind === "상세") checks[`${kind}:재읽기본문:${k}`] = v;
    writeFileSync(join(dir, name), buf);
    files.push({ name, kind, bytes: buf.length });
  };
  const leak = leakChecks(mainMd + "\n" + sumMd, d);
  for (const [k, v] of Object.entries(leak)) checks[`본문:${k}`] = v;
  if (!Object.values(leak).every(Boolean)) throw new Error(`보고서 점검 실패(생성 중단): ${Object.entries(leak).filter(([, v]) => !v).map(([k]) => k).join(", ")}`);
  await emit("상세보고서.hwpx", "상세", mainMd, images);
  await emit("요약1장.hwpx", "요약", sumMd, {});
  let note: string | undefined;
  if (test) note = "시험 데이터로 생성했으므로 실명(대외비) 부록은 만들지 않았다.";
  else await emit("대외비부록.hwpx", "부록", composeAppendix(sel), {});
  const snapshot = {
    생성시각: new Date().toISOString(), 데이터종류: d.kind, 데이터기준일: d.to, 기준데이터셋해시: d.hash, 임계값버전: a.config.thresholdVersion,
    설정: a.config, 집단별임계수치: a.cohortThresholds, 등급분포: a.gradeCounts, 지표발동률: a.caseRates, 제외건수: a.excluded,
    시뮬레이션: d.simulation ?? null, 해시: createHash("sha256").update(mainMd).digest("hex"),
  };
  writeFileSync(join(dir, "스냅샷.json"), JSON.stringify(snapshot, null, 2), "utf8");
  files.push({ name: "스냅샷.json", kind: "스냅샷", bytes: JSON.stringify(snapshot).length });
  if (!Object.values(checks).every(Boolean)) throw new Error(`보고서 구조 검증 실패: ${JSON.stringify(checks)}`);
  return { dir, files, checks, note };
}
