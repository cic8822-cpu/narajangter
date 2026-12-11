import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { startServer } from "./server/server.ts";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const noOpen = process.argv.includes("--no-open") || process.env.NJ_NO_OPEN === "1";

const s = await startServer({ appDir, dataDir: process.env.NJ_DATA_DIR });
console.log(s.reused ? "이미 실행 중입니다. 기존 주소를 엽니다." : "서버를 시작했습니다.");
console.log(`주소: ${s.url}`);
console.log("종료하려면 화면 오른쪽 위 '종료' 버튼을 누르거나 이 창을 닫으세요.");
if (!noOpen) spawn("cmd", ["/c", "start", "", s.url], { stdio: "ignore", detached: true }).unref();
if (s.reused) process.exit(0);
