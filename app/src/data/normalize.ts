export interface Share { firmId: string; pct: number }

/** 공동수급 지분율로 금액을 안분한다. 합계가 원금액과 정확히 일치하도록 반올림 잔액은 지분이 가장 큰 업체에 더한다. */
export function allocateShares(amount: number, shares: Share[]): { firmId: string; amount: number }[] {
  const total = shares.reduce((s, x) => s + x.pct, 0);
  if (shares.length === 0 || total <= 0) throw new Error("지분율 합계가 0 이하");
  const out = shares.map((x) => ({ firmId: x.firmId, amount: Math.floor((amount * x.pct) / total) }));
  const rest = amount - out.reduce((s, x) => s + x.amount, 0);
  const biggest = shares.reduce((bi, x, i) => (x.pct > shares[bi]!.pct ? i : bi), 0);
  out[biggest]!.amount += rest;
  return out;
}

/** 사업자등록번호 정규화: 숫자만 남기고 10자리가 아니면 null. */
export function normalizeBizNo(raw: string): string | null {
  const d = raw.replace(/\D/g, "");
  return d.length === 10 ? d : null;
}

const SIDO: Record<string, string> = {
  서울: "서울특별시", 부산: "부산광역시", 대구: "대구광역시", 인천: "인천광역시", 광주: "광주광역시", 대전: "대전광역시", 울산: "울산광역시",
  세종: "세종특별자치시", 경기: "경기도", 강원: "강원특별자치도", 충북: "충청북도", 충남: "충청남도", 전북: "전북특별자치도", 전남: "전라남도",
  경북: "경상북도", 경남: "경상남도", 제주: "제주특별자치도",
};
/** 시·도 표기 정규화. 약칭·구 명칭(강원도, 전라북도)을 현행 정식 명칭으로 맞춘다. 알 수 없으면 null. */
export function normalizeSido(raw: string): string | null {
  const t = raw.trim();
  if (Object.values(SIDO).includes(t)) return t;
  if (t === "강원도") return SIDO["강원"]!;
  if (t === "전라북도") return SIDO["전북"]!;
  const key = Object.keys(SIDO).find((k) => t.startsWith(k));
  return key ? SIDO[key]! : null;
}
