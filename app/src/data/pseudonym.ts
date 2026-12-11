import { createHmac } from "node:crypto";
import { normalizeBizNo } from "./normalize.ts";

/** 사업자등록번호를 솔트(HMAC-SHA256) 해시 16자리로 바꾼다. 기본 꾸러미에는 이 값만 들어가고 실명·사업자번호는 넣지 않는다. 솔트는 관리자만 보관. */
export function pseudonymizeBizNo(bizNo: string, salt: string): string {
  if (salt.length < 16) throw new Error("솔트는 16자 이상이어야 합니다");
  const n = normalizeBizNo(bizNo);
  if (!n) throw new Error("사업자등록번호 형식이 올바르지 않습니다");
  return createHmac("sha256", salt).update(n).digest("hex").slice(0, 16);
}
