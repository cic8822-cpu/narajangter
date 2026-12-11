import { describe, expect, it } from "vitest";
import { createNaraFetcher, lastRoundBidders, methodOf, parseAgency, schoolYearOf, toBid } from "../src/collector/nara.ts";
import { classifyResponse } from "../src/collector/classify.ts";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const contract = (o: Record<string, string> = {}): Record<string, string> => ({
  untyCntrctNo: "R26TE19430523", dcsnCntrctNo: "R26TA0236870200", cntrctNm: "2027학년도 인천예일고등학교 신입생 교복 학교주관구매 입찰",
  cntrctCnclsMthdNm: "제한경쟁", cntrctCnclsDate: "2026-11-02", totCntrctAmt: "0", thtmCntrctAmt: "35000000", ntceNo: "R26BK01800001",
  cntrctInsttCd: "7310253", cntrctInsttNm: "인천광역시교육청 인천예일고등학교", dminsttList: "[1^7310253^인천광역시교육청 인천예일고등학교^교육기관^^^]",
  corpList: "[1^주계약업체^단독^스마트 마산점^유효숙^대한민국^100^스마트 마산점^^608-17-70119]", ...o,
});
const body = (items: unknown[], total = items.length) => JSON.stringify({ response: { header: { resultCode: "00", resultMsg: "정상" }, body: { items, totalCount: total, pageNo: 1, numOfRows: 100 } } });
const res = (text: string, status = 200) => Promise.resolve(new Response(text, { status }));

describe("기관명·계약방법·학년도 파싱", () => {
  it("교육청·교육지원청·학교를 구분하고 시·도를 정규화한다", () => {
    expect(parseAgency("인천광역시교육청 인천예일고등학교")).toEqual({ region: "인천광역시", sigungu: "인천광역시 직할", agencyType: "학교" });
    expect(parseAgency("대구광역시동부교육청 신기중학교")).toMatchObject({ region: "대구광역시", sigungu: "대구광역시 동부", agencyType: "학교" });
    expect(parseAgency("서울특별시동작교육청")).toMatchObject({ region: "서울특별시", sigungu: "서울특별시 동작", agencyType: "교육청" });
    expect(parseAgency("강원도교육청 어느학교").region).toBe("강원특별자치도");
    expect(parseAgency("알 수 없는 기관").region).toBe("미상");
  });
  it("계약방법: 제한·일반·수의, 2단계는 제목으로, 소액수의는 구분하지 않는다", () => {
    expect(methodOf({ cntrctCnclsMthdNm: "제한경쟁" })).toBe("제한경쟁");
    expect(methodOf({ cntrctCnclsMthdNm: "일반경쟁" })).toBe("일반경쟁");
    expect(methodOf({ cntrctCnclsMthdNm: "수의계약", thtmCntrctAmt: "1000000" })).toBe("수의계약");
    expect(methodOf({ cntrctCnclsMthdNm: "제한경쟁", cntrctNm: "교복 2단계 경쟁입찰" })).toBe("2단계경쟁");
    expect(methodOf({ cntrctCnclsMthdNm: "협상" })).toBe("기타");
  });
  it("학년도는 제목 우선, 없으면 3월 기준", () => {
    expect(schoolYearOf("2027학년도 교복", "2026-11-02")).toBe(2027);
    expect(schoolYearOf("교복 구매", "2026-11-02")).toBe(2026);
    expect(schoolYearOf("교복 구매", "2026-02-02")).toBe(2025);
  });
});

describe("계약·응찰자 → Bid", () => {
  it("금액은 금차금액, 변경차수는 확정계약번호 끝 두 자리+1, 사업자번호 정규화", () => {
    const b = toBid(contract({ dcsnCntrctNo: "R26TA0236870203" }), undefined)!;
    expect(b).toMatchObject({ amount: 35000000, version: 4, winnerId: "6081770119", agencyCode: "7310253", contractNo: "R26TE19430523", schoolYear: 2027, method: "제한경쟁" });
    expect(b.bidders).toEqual(["6081770119"]);
    expect(b.winnerRate).toBeUndefined();
  });
  it("응찰자 중 낙찰자의 투찰률이 winnerRate가 된다", () => {
    const b = toBid(contract(), [{ bizno: "6081770119", amount: 338600, rate: 98.436 }, { bizno: "1112223330", amount: 340000, rate: 99.1 }])!;
    expect(b.winnerRate).toBe(98.436);
    expect(b.bidders.sort()).toEqual(["1112223330", "6081770119"]);
    expect(b.bidAmounts).toEqual({ "6081770119": 338600, "1112223330": 340000 });
  });
  it("낙찰업체·계약번호·기관코드가 없으면 버린다", () => {
    expect(toBid(contract({ corpList: "" }), undefined)).toBeUndefined();
    expect(toBid(contract({ untyCntrctNo: "" }), undefined)).toBeUndefined();
  });
  it("개찰결과는 마지막 차수·재입찰의 응찰자만 쓴다", () => {
    const rows = [
      { bidNtceOrd: "000", rbidNo: "000", prcbdrBizno: "111-11-11111", bidprcAmt: "10", bidprcrt: "90" },
      { bidNtceOrd: "000", rbidNo: "001", prcbdrBizno: "222-22-22222", bidprcAmt: "20", bidprcrt: "91" },
      { bidNtceOrd: "000", rbidNo: "001", prcbdrBizno: "333-33-33333", bidprcAmt: "30", bidprcrt: "" },
    ];
    expect(lastRoundBidders(rows)).toEqual([{ bizno: "2222222222", amount: 20, rate: 91 }, { bizno: "3333333333", amount: 30, rate: undefined }]);
  });
});

describe("실 API 어댑터(모의 fetch)", () => {
  const q = { operation: "contract", scope: "교복", from: "2026-11-01", to: "2026-11-07", page: 1, pageSize: 100 };

  it("제목 재분류(학교복합시설 제외)·개찰결과 결합·키는 URL에만", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (u: string) => {
      urls.push(u);
      if (u.includes("CntrctInfoService")) return res(body([contract(), contract({ untyCntrctNo: "X2", cntrctNm: "여주초 학교복합시설 관급자재 구매" })], 326));
      return res(body([{ bidNtceOrd: "000", rbidNo: "000", prcbdrBizno: "6081770119", bidprcAmt: "338600", bidprcrt: "98.436" }, { bidNtceOrd: "000", rbidNo: "000", prcbdrBizno: "111-11-11111", bidprcAmt: "340000", bidprcrt: "99" }]));
    }) as unknown as typeof fetch;
    const r = await createNaraFetcher({ serviceKey: KEY, fetchImpl, pauseMs: 0 })(q);
    expect(r.bids).toHaveLength(1);
    expect(r.bids[0]).toMatchObject({ winnerRate: 98.436, bidders: expect.arrayContaining(["6081770119", "1111111111"]) });
    expect(classifyResponse(r.info)).toEqual({ kind: "ok", totalCount: 326 });
    expect(urls[0]).toContain("inqryBgnDate=20261101");
    expect(urls[0]).toContain("inqryEndDate=20261107");
    expect(urls[0]).toContain("numOfRows=100");
    expect(urls[1]).toContain("bidNtceNo=R26BK01800001");
    expect(urls.every((u) => u.includes(`serviceKey=${KEY}`))).toBe(true);
  });

  it("공고번호가 없는 계약(수의 등)은 개찰결과를 부르지 않는다", async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls++; return res(body([contract({ ntceNo: "", cntrctCnclsMthdNm: "수의계약" })])); }) as unknown as typeof fetch;
    const r = await createNaraFetcher({ serviceKey: KEY, fetchImpl, pauseMs: 0 })(q);
    expect(calls).toBe(1);
    expect(r.bids[0]).toMatchObject({ method: "수의계약", bidders: ["6081770119"] });
  });

  it("오류 응답 분류: 일일 한도 22=429, 초당 한도 23=일시 오류, 범위 초과 07·키 미등록 30=재시도 안 함", async () => {
    const gw = (code: string) => JSON.stringify({ OpenAPI_ServiceResponse: { cmmMsgHeader: { errMsg: "E", returnReasonCode: code } } });
    const go = async (text: string, status: number) => createNaraFetcher({ serviceKey: KEY, fetchImpl: (async () => res(text, status)) as unknown as typeof fetch, pauseMs: 0 })(q);
    expect((await go(gw("22"), 200)).info.status).toBe(429);
    const t = classifyResponse((await go(gw("23"), 200)).info);
    expect(t).toMatchObject({ kind: "error", transient: true });
    const range = classifyResponse((await go(JSON.stringify({ "nkoneps.com.response.ResponseError": { header: { resultCode: "07", resultMsg: "입력범위값 초과 에러" } } }), 200)).info);
    expect(range).toMatchObject({ kind: "error", transient: false, detail: "resultCode 07" });
    const unreg = classifyResponse((await go(gw("30"), 403)).info);
    expect(unreg).toMatchObject({ kind: "error", reason: "http", transient: false });
  });

  it("결과 0건이면 빈 구간, 개찰결과 오류는 예외(키 없음)", async () => {
    const empty = await createNaraFetcher({ serviceKey: KEY, fetchImpl: (async () => res(body([], 0))) as unknown as typeof fetch })(q);
    expect(classifyResponse(empty.info).kind).toBe("empty");
    const fetchImpl = (async (u: string) => (u.includes("CntrctInfoService") ? res(body([contract()])) : res("<html>err</html>", 502))) as unknown as typeof fetch;
    const err = await createNaraFetcher({ serviceKey: KEY, fetchImpl, pauseMs: 0 })(q).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/개찰결과 응답 이상/);
    expect((err as Error).message).not.toContain(KEY);
  });
});
