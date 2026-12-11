import { describe, it, expect } from "vitest";
import { maskSecrets, containsSecret, looksLikeServiceKey, secretForms } from "../src/security/mask.ts";

const KEY = "AbC+dEf/123456==";
const ENC = encodeURIComponent(KEY);
const B64 = Buffer.from(KEY).toString("base64");

describe("maskSecrets", () => {
  it("URL의 serviceKey 값을 모두 가리고 다른 파라미터는 보존", () => {
    const m = maskSecrets(`GET https://x/y?serviceKey=${ENC}&pageNo=1`, []);
    expect(m).toContain("serviceKey=***");
    expect(m).toContain("pageNo=1");
    expect(m).not.toContain(ENC);
    expect(m).not.toContain("dEf");
  });
  it("원문·URL 인코딩·Base64·base64url·소문자 인코딩을 가린다", () => {
    const b64url = B64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const text = [KEY, ENC, ENC.toLowerCase(), B64, b64url].join(" | ");
    const m = maskSecrets(text, [KEY]);
    for (const f of [KEY, ENC, ENC.toLowerCase(), B64, b64url]) expect(m).not.toContain(f);
  });
  it("인코딩 키를 설정했을 때 디코딩 키의 Base64도 가린다", () => {
    const m = maskSecrets(Buffer.from(KEY).toString("base64"), [ENC]);
    expect(m).not.toContain(B64);
  });
  it("'+'가 공백으로 바뀐 형태도 가린다", () => {
    const m = maskSecrets(`값=${KEY.replaceAll("+", " ")}`, [KEY]);
    expect(m).not.toContain("dEf");
  });
  it("JSON·헤더 형태의 serviceKey를 secrets 없이도 가린다", () => {
    expect(maskSecrets('{"serviceKey":"abcdef123456"}', [])).not.toContain("abcdef123456");
    expect(maskSecrets("serviceKey: abcdef123456", [])).not.toContain("abcdef123456");
  });
  it("잘못된 % 표기가 든 키에서도 예외 없이 동작", () => {
    expect(() => maskSecrets("abcd%zz1234", ["abcd%zz1234"])).not.toThrow();
    expect(maskSecrets("abcd%zz1234", ["abcd%zz1234"])).not.toContain("abcd%zz1234");
  });
  it("짧은 키도 가린다(경고만)", () => {
    expect(maskSecrets("key=abc123", ["abc123"])).not.toContain("abc123");
  });
  it("myserviceKey= 같은 다른 이름은 건드리지 않는다", () => {
    expect(maskSecrets("myserviceKey=hello", [])).toBe("myserviceKey=hello");
  });
  it("키가 없는 문장은 그대로", () => {
    expect(maskSecrets("정상 문장", [KEY])).toBe("정상 문장");
  });
});

describe("Base64 안에 묻힌 키", () => {
  it("앞에 다른 바이트가 붙어 정렬이 어긋나도 탐지한다(0·1·2바이트 접두)", () => {
    for (const prefix of ["", "u:", "user:", "Authorization: Basic "]) {
      const embedded = Buffer.from(`${prefix}${KEY}`).toString("base64");
      expect(containsSecret(`x ${embedded} y`, [KEY])).toBe(true);
      const masked = maskSecrets(`x ${embedded} y`, [KEY]);
      expect(masked).toContain("***");
      expect(containsSecret(masked, [KEY])).toBe(false);
    }
  });
  it("값이 8자 미만인 환경변수는 시크릿으로 보지 않는다", async () => {
    const { secretsFromEnv } = await import("../src/security/mask.ts");
    expect(secretsFromEnv({ API_TOKEN: "1", MY_SECRET: "false", NARA_SERVICE_KEY: "abcdefghijk" })).toEqual(["abcdefghijk"]);
  });
});

describe("탐지(containsSecret / looksLikeServiceKey)", () => {
  it("형태별 포함 여부", () => {
    expect(containsSecret(`x ${ENC} y`, [KEY])).toBe(true);
    expect(containsSecret("깨끗한 텍스트", [KEY])).toBe(false);
    expect(secretForms("")).toEqual([]);
  });
  it("긴 값이 붙은 serviceKey만 탐지, 템플릿 문자열은 통과", () => {
    expect(looksLikeServiceKey("serviceKey=" + "a".repeat(40))).toBe(true);
    expect(looksLikeServiceKey("serviceKey=${encodeURIComponent(KEY)}")).toBe(false);
  });
});
