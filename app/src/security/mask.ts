// 로그·에러 출력에서 serviceKey를 제거한다.
// 원문·디코딩·URL 인코딩(대소문자 무시)·Base64·base64url·'+'가 공백이 된 형태를 모두 가린다.
const KEY_PARAM = /(?<![A-Za-z])(serviceKey["']?\s*(?:=|%3D|:)\s*["']?)[^&\s"'<]+/gi;
const SECRET_NAME = /service.?key|api.?key|token|secret/i;

function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 키 하나가 로그에 나타날 수 있는 모든 형태 */
export function secretForms(secret: string): string[] {
  if (!secret) return [];
  const decoded = safeDecode(safeDecode(secret));
  const bases = new Set([secret, decoded, encodeURIComponent(secret), encodeURIComponent(decoded), decoded.replaceAll("+", " ")]);
  const forms = new Set<string>();
  for (const b of bases) {
    forms.add(b);
    const b64 = Buffer.from(b).toString("base64");
    forms.add(b64);
    forms.add(b64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""));
    for (const pad of [1, 2]) {
      const e = Buffer.from(" ".repeat(pad) + b).toString("base64").slice(4, -4);
      if (e.length >= 8) forms.add(e);
    }
  }
  forms.delete("");
  return [...forms];
}

/** process.env에서 키·토큰류 값을 모은다. .env 로딩 이후 호출 */
export function secretsFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.entries(env)
    .filter(([k, v]) => SECRET_NAME.test(k) && v && v.length >= 8)
    .map(([, v]) => v as string);
}

export function maskSecrets(text: string, secrets: string[] = secretsFromEnv()): string {
  let out = text.replace(KEY_PARAM, "$1***");
  for (const s of secrets) {
    if (s.length < 8) console.warn("경고: 8자 미만 시크릿도 마스킹 대상에 포함됩니다.");
    for (const f of secretForms(s)) out = out.replace(new RegExp(escapeRe(f), "gi"), "***");
  }
  return out;
}

/** 마스킹 없이 '키가 들어 있는지'만 판단한다(커밋·출력 검사용). 값은 반환하지 않는다 */
export function containsSecret(text: string, secrets: string[]): boolean {
  return secrets.some((s) => secretForms(s).some((f) => new RegExp(escapeRe(f), "i").test(text)));
}

/** 실제 키처럼 긴 값이 붙은 serviceKey= 형태(secrets 없이도 탐지) */
export function looksLikeServiceKey(text: string): boolean {
  return /(?<![A-Za-z])serviceKey["']?\s*(?:=|%3D|:)\s*["']?[A-Za-z0-9%+/=_-]{30,}/i.test(text);
}
