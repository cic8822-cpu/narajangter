import type { Bid, Method } from "../analysis/types.ts";
import { normalizeBizNo, normalizeSido } from "../data/normalize.ts";
import type { FetchPage, PageResult } from "./collect.ts";
import type { ResponseInfo } from "./classify.ts";

// 근거: P0_API검증.md (2026-12-11 실호출). 계약정보 7일 상한, 제목 검색은 부분 일치, 응찰 전원은 개찰결과 Compt 오퍼레이션.
const BASE = "https://apis.data.go.kr/1230000";
export const CONTRACT_PATH = "ao/CntrctInfoService/getCntrctInfoListThngPPSSrch";
export const BIDDERS_PATH = "as/ScsbidInfoService/getOpengResultListInfoOpengCompt";

// "학교복합시설"처럼 '학'+'교복'으로 걸리는 오탐을 제목 재분류로 거른다.
const UNIFORM_TITLE = /(?<!학)교복/;

type Raw = Record<string, string | undefined>;

interface Envelope { status: number; kind: ResponseInfo["bodyKind"]; code?: string; total?: number; items: Raw[] }

interface Wire {
  OpenAPI_ServiceResponse?: { cmmMsgHeader?: { returnReasonCode?: string | number } };
  "nkoneps.com.response.ResponseError"?: { header?: { resultCode?: string | number } };
  response?: { header?: { resultCode?: string | number }; body?: { totalCount?: string | number; items?: Raw[] | { item?: Raw | Raw[] } | "" } };
}

function parseEnvelope(status: number, text: string): Envelope {
  if (!text.trim()) return { status, kind: "empty", items: [] };
  let j: Wire;
  try { j = JSON.parse(text) as Wire; } catch { return { status, kind: /^\s*</.test(text) ? "html" : "empty", items: [] }; }
  const gw = j?.OpenAPI_ServiceResponse?.cmmMsgHeader;
  if (gw) return { status, kind: "json", code: String(gw.returnReasonCode ?? ""), items: [] };
  const err = j?.["nkoneps.com.response.ResponseError"]?.header;
  if (err) return { status, kind: "json", code: String(err.resultCode ?? ""), items: [] };
  const header = j?.response?.header;
  const body = j?.response?.body;
  const raw = body?.items;
  const one = raw && !Array.isArray(raw) ? raw.item : undefined;
  const items: Raw[] = Array.isArray(raw) ? raw : Array.isArray(one) ? one : one ? [one] : [];
  return { status, kind: "json", code: header?.resultCode === undefined ? undefined : String(header.resultCode), total: body?.totalCount === undefined ? undefined : Number(body.totalCount), items };
}

/** 게이트웨이 오류 코드를 수집기 분류용 HTTP 상태로 바꾼다: 22(일일 한도)=429(중단·재개), 23·01·05=일시 오류(재시도). */
function toInfo(e: Envelope): ResponseInfo {
  if (e.kind === "json" && e.total === undefined && e.code !== undefined) {
    if (e.code === "22") return { status: 429, bodyKind: "json", resultCode: e.code };
    if (["23", "01", "05"].includes(e.code)) return { status: 503, bodyKind: "json", resultCode: e.code };
  }
  return { status: e.status, bodyKind: e.kind, resultCode: e.code, totalCount: e.total };
}

const SIDO_PREFIX = [
  "서울특별시", "부산광역시", "대구광역시", "인천광역시", "광주광역시", "대전광역시", "울산광역시", "세종특별자치시", "경기도",
  "강원특별자치도", "강원도", "충청북도", "충청남도", "전북특별자치도", "전라북도", "전라남도", "경상북도", "경상남도", "제주특별자치도",
];

/** 기관명("대구광역시동부교육청 신기중학교")에서 시·도, 교육지원청 단위, 기관 유형을 뽑는다. 시·군·구 필드는 API에 없어 교육지원청 이름으로 대신한다(한계는 P0_API검증.md). */
export function parseAgency(name: string): { region: string; sigungu: string; agencyType: Bid["agencyType"] } {
  const n = name.trim();
  const prefix = SIDO_PREFIX.find((p) => n.startsWith(p));
  const region = prefix ? (normalizeSido(prefix) ?? prefix) : "미상";
  const rest = prefix ? n.slice(prefix.length) : n;
  const [head = "", ...tail] = rest.split(/\s+/);
  const local = head.replace(/(교육지원청|교육청)$/, "");
  return { region, sigungu: `${region} ${local || "직할"}`, agencyType: tail.join("").length > 0 ? "학교" : "교육청" };
}

const entries = (s: string | undefined): string[][] => [...(s ?? "").matchAll(/\[([^\]]*)\]/g)].map((m) => (m[1] ?? "").split("^"));

export function methodOf(item: Raw): Method {
  const m = item.cntrctCnclsMthdNm ?? "";
  if (/2단계/.test(m) || /2단계/.test(item.cntrctNm ?? "")) return "2단계경쟁";
  if (m.includes("제한")) return "제한경쟁";
  if (m.includes("일반")) return "일반경쟁";
  if (m.includes("수의")) return "수의계약"; // 소액수의 구분은 법령 근거 확인 전까지 하지 않는다
  return "기타";
}

export function schoolYearOf(title: string, date: string): number {
  const m = title.match(/(20\d\d)\s*학년도/);
  if (m) return Number(m[1]);
  const y = Number(date.slice(0, 4)), month = Number(date.slice(5, 7));
  return month >= 3 ? y : y - 1;
}

interface BidderRow { bizno: string; amount: number; rate?: number }

export function toBid(item: Raw, bidders: BidderRow[] | undefined): Bid | undefined {
  const title = item.cntrctNm ?? "";
  const corps = entries(item.corpList);
  const main = corps.find((c) => (c[1] ?? "").includes("주계약")) ?? corps[0];
  const winner = normalizeBizNo(main?.[main.length - 1] ?? "");
  const dcsn = item.dcsnCntrctNo ?? "";
  const contractNo = item.untyCntrctNo;
  const dm = entries(item.dminsttList)[0];
  const agencyCode = dm?.[1] || item.cntrctInsttCd;
  const date = item.cntrctCnclsDate;
  if (!winner || !contractNo || !agencyCode || !date) return undefined;
  const { region, sigungu, agencyType } = parseAgency(dm?.[2] || item.cntrctInsttNm || "");
  const amount = Number(item.thtmCntrctAmt) || Number(item.totCntrctAmt) || 0;
  const ord = /\d{2}$/.test(dcsn) ? Number(dcsn.slice(-2)) : 0;
  const method = methodOf(item);
  const bidAmounts: Record<string, number> = {};
  for (const b of bidders ?? []) bidAmounts[b.bizno] = b.amount;
  const ids = new Set([winner, ...(bidders ?? []).map((b) => b.bizno)]);
  return {
    id: dcsn || contractNo, date, schoolYear: schoolYearOf(title, date), agencyType, region, sigungu, method, amount, winnerId: winner,
    winnerRate: bidders?.find((b) => b.bizno === winner)?.rate, bidders: [...ids], bidAmounts: bidders?.length ? bidAmounts : undefined,
    title, agencyCode, contractNo, version: ord + 1,
  };
}

/** 개찰결과 행에서 가장 마지막 차수·재입찰의 응찰자만 남긴다. */
export function lastRoundBidders(rows: Raw[]): BidderRow[] {
  const key = (r: Raw): string => `${r.bidNtceOrd ?? ""}|${r.rbidNo ?? ""}`;
  const last = rows.map(key).sort().pop();
  const out = new Map<string, BidderRow>();
  for (const r of rows) {
    if (key(r) !== last) continue;
    const bizno = normalizeBizNo(r.prcbdrBizno ?? "");
    if (!bizno) continue;
    const rate = Number(r.bidprcrt);
    out.set(bizno, { bizno, amount: Number(r.bidprcAmt) || 0, rate: Number.isFinite(rate) && r.bidprcrt ? rate : undefined });
  }
  return [...out.values()];
}

export interface NaraFetcherOptions { serviceKey: string; fetchImpl?: typeof fetch; timeoutMs?: number; pauseMs?: number; sleep?: (ms: number) => Promise<void> }

const ymd = (iso: string): string => iso.replaceAll("-", "");

/** 계약정보 한 쪽을 받아 제목 재분류 후 응찰 전원(개찰결과)을 붙여 Bid로 만든다. scope=검색어(예: "교복"). from~to는 7일 이내여야 한다. */
export function createNaraFetcher(o: NaraFetcherOptions): FetchPage {
  const f = o.fetchImpl ?? fetch;
  const key = /%[0-9A-F]{2}/i.test(o.serviceKey) ? o.serviceKey : encodeURIComponent(o.serviceKey);
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const call = async (path: string, params: Record<string, string>): Promise<Envelope> => {
    const url = `${BASE}/${path}?serviceKey=${key}&type=json&${new URLSearchParams(params)}`;
    const r = await f(url, { signal: AbortSignal.timeout(o.timeoutMs ?? 30000) });
    return parseEnvelope(r.status, await r.text());
  };
  return async (q): Promise<PageResult> => {
    const list = await call(CONTRACT_PATH, { inqryDiv: "1", inqryBgnDate: ymd(q.from), inqryEndDate: ymd(q.to), cntrctNm: q.scope, pageNo: String(q.page), numOfRows: String(q.pageSize) });
    const info = toInfo(list);
    if (list.status !== 200 || list.kind !== "json" || list.code !== "00" || !list.total) return { info, bids: [] };
    const bids: Bid[] = [];
    for (const item of list.items) {
      if (!UNIFORM_TITLE.test(item.cntrctNm ?? "")) continue;
      let bidders: BidderRow[] | undefined;
      if (item.ntceNo) {
        await sleep(o.pauseMs ?? 120);
        const c = await call(BIDDERS_PATH, { inqryDiv: "2", bidNtceNo: item.ntceNo, pageNo: "1", numOfRows: "100" });
        const ci = toInfo(c);
        if (ci.status === 429) return { info: ci, bids: [] };
        if (c.status !== 200 || c.kind !== "json" || c.code !== "00") throw new Error(`개찰결과 응답 이상(HTTP ${c.status}, 코드 ${c.code ?? "없음"}) 공고 ${item.ntceNo}`);
        bidders = lastRoundBidders(c.items);
      }
      const bid = toBid(item, bidders);
      if (bid) bids.push(bid);
    }
    return { info, bids };
  };
}
