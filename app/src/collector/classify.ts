export interface ResponseInfo {
  status: number;
  bodyKind: "json" | "xml" | "html" | "empty";
  resultCode?: string;
  totalCount?: number;
}
export type Classification =
  | { kind: "ok"; totalCount: number }
  | { kind: "empty" }
  | { kind: "error"; reason: "http" | "format" | "code" | "missing_total"; transient: boolean; detail: string };

/** [API미확인] resultCode 정상값은 P0에서 실제 응답으로 확정한다. 기본값 "00"은 가정이다. */
export const DEFAULT_OK_CODES = ["00"];

/** (HTTP 상태, 본문 형식, resultCode, totalCount) 4값으로 응답을 분류한다. 게이트웨이 오류가 HTTP 200·XML로 와도 오류로 본다. */
export function classifyResponse(r: ResponseInfo, okCodes: string[] = DEFAULT_OK_CODES): Classification {
  if (r.status !== 200) return { kind: "error", reason: "http", transient: r.status === 429 || r.status >= 500, detail: `HTTP ${r.status}` };
  if (r.bodyKind === "html" || r.bodyKind === "empty") return { kind: "error", reason: "format", transient: true, detail: `본문 형식 ${r.bodyKind}` };
  if (r.resultCode === undefined || !okCodes.includes(r.resultCode)) {
    return { kind: "error", reason: "code", transient: false, detail: `resultCode ${r.resultCode ?? "없음"}` };
  }
  if (r.totalCount === undefined || Number.isNaN(r.totalCount)) return { kind: "error", reason: "missing_total", transient: false, detail: "totalCount 없음" };
  return r.totalCount === 0 ? { kind: "empty" } : { kind: "ok", totalCount: r.totalCount };
}
