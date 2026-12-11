import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** 키 저장 위치: 번들 폴더가 아니라 사용자 계정 폴더. NJ_ENV_PATH로 재지정(시험용). */
export function defaultEnvPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.NJ_ENV_PATH ?? join(env.LOCALAPPDATA ?? homedir(), "narajangteo-uniform", ".env");
}

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m?.[1]) out[m[1]] = (m[2] ?? "").replace(/^["']|["']$/g, "");
  }
  return out;
}

export function loadEnvFile(path: string, env: NodeJS.ProcessEnv = process.env): void {
  if (!existsSync(path)) return;
  for (const [k, v] of Object.entries(parseEnv(readFileSync(path, "utf8")))) if (env[k] === undefined) env[k] = v;
}
