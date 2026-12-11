// 사용: node scripts/scan-secrets.ts --staged | --hook
// .env의 키·토큰 값(및 인코딩 형태)이 커밋 diff 또는 도구 출력에 있으면 종료 코드 1/2. 값은 절대 출력하지 않는다.
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { containsSecret, looksLikeServiceKey, secretsFromEnv } from "../src/security/mask.ts";
import { defaultEnvPath, parseEnv } from "../src/security/envpath.ts";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");

function envSecrets(): string[] {
  const found = secretsFromEnv();
  for (const p of [join(appDir, ".env"), defaultEnvPath()]) if (existsSync(p)) found.push(...secretsFromEnv(parseEnv(readFileSync(p, "utf8"))));
  return found;
}

function readStdin(): string {
  try { return readFileSync(0, "utf8"); } catch { return ""; }
}

const mode = process.argv[2];
const secrets = envSecrets();
let text = "";
if (mode === "--staged") {
  text = execFileSync("git", ["diff", "--cached", "-U0"], { cwd: appDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
} else if (mode === "--hook") {
  text = readStdin();
} else {
  console.error("사용법: --staged | --hook");
  process.exit(64);
}

if (containsSecret(text, secrets) || looksLikeServiceKey(text)) {
  console.error("시크릿 탐지: 키로 보이는 문자열이 발견되었습니다(값은 표시하지 않음). 제거 후 다시 시도하세요.");
  process.exit(mode === "--hook" ? 2 : 1);
}
