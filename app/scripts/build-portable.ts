// 사용: npm run package → dist/교복계약검토_포터블/ (node.exe 포함, 키·.env·시험DB 미포함)
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync, readdirSync, statSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { looksLikeServiceKey } from "../src/security/mask.ts";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(appDir, "dist", "교복계약검토_포터블");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "runtime"), { recursive: true });
mkdirSync(join(out, "data"), { recursive: true });
cpSync(process.execPath, join(out, "runtime", "node.exe"));
const dest = join(out, "app");
mkdirSync(dest, { recursive: true });
for (const f of ["src", "public"]) cpSync(join(appDir, f), join(dest, f), { recursive: true });
for (const f of ["package.json", "package-lock.json"]) cpSync(join(appDir, f), join(dest, f));
const inst = spawnSync("npm", ["ci", "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: dest, shell: true, encoding: "utf8" });
if (inst.status !== 0) { console.error(inst.stdout, inst.stderr); process.exit(1); }

const real = join(appDir, "data", "real.sqlite");
if (existsSync(real)) {
  const db = new DatabaseSync(real);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  cpSync(real, join(out, "data", "baseline.sqlite"));
  console.log("기준 데이터셋(baseline.sqlite)을 포함했습니다.");
} else console.log("실데이터(data/real.sqlite)가 없어 데이터 파일 없이 만듭니다(첫 실행 시 합성 시험 데이터로 시작).");

writeFileSync(join(out, "실행.bat"), [
  "@echo off", "chcp 65001 >nul", "cd /d \"%~dp0app\"", "set \"NJ_DATA_DIR=%~dp0data\"",
  "\"%~dp0runtime\\node.exe\" src\\main.ts", "if errorlevel 1 pause",
].join("\r\n") + "\r\n", "utf8");
writeFileSync(join(out, "사용안내.txt"), [
  "교복 계약 입찰 패턴 검토 도구 사용 안내", "",
  "1. 이 폴더 전체를 원하는 위치(한글·공백이 있는 경로 가능)에 복사하고 실행.bat을 더블클릭합니다. 설치와 관리자 권한은 필요 없습니다.",
  "2. 브라우저가 자동으로 열립니다. 열리지 않으면 검은 창에 표시된 주소(127.0.0.1)를 복사해 브라우저에 붙여넣으세요. 이 주소는 이 PC 안에서만 동작합니다.",
  "3. 처음 한 번 화면 오른쪽 위 'API 키 설정'에서 본인이 신청한 공공데이터포털 인증키를 입력합니다. 키는 이 폴더가 아니라 사용자 계정 폴더(%LOCALAPPDATA%\\narajangteo-uniform\\.env)에만 저장되므로, 이 폴더를 복사·공유·OneDrive에 올려도 키가 따라가지 않습니다. 화면과 로그에도 나오지 않습니다. 다른 사람과 키를 공유하지 마세요.",
  "4. 종료는 화면의 '종료' 버튼을 누르세요. 30분간 사용하지 않으면 자동으로 종료됩니다.", "",
  "[주의] 데이터와 보고서", 
  "- data\\baseline.sqlite는 관리자가 배포한 기준 데이터셋입니다. 보고서 수치는 이 파일에서만 계산됩니다. 수정하거나 삭제하지 마세요.",
  "- 업체 실명·사업자번호는 기본 꾸러미에 들어 있지 않고 해시 식별자만 있습니다. 대외비 부록(익명 코드와 식별자 대응표)은 app\\reports에 생성되므로 폴더를 공유하기 전에 지우세요. 배포 대상자, 보관 장소, 보존 기간은 관리자가 정합니다.",
  "- 모든 화면과 보고서의 수치는 '통계적 이상 패턴이며 위법 여부를 뜻하지 않는다'는 전제입니다. 담합 여부를 판정하지 않습니다.",
  "- 결과는 나라장터에 공개된 계약에 한정되며 전국 교복 시장 전체를 대표하지 않습니다.", "",
  "[문제 해결]", "- 같은 창을 두 번 실행해도 새로 시작하지 않고 기존 주소를 엽니다.", "- 보안 프로그램이 실행을 막으면 보안 담당자에게 runtime\\node.exe 허용을 요청하세요.", "- 보고서는 app\\reports 폴더에 저장됩니다. 한컴오피스에서 열어 서식을 확인하세요.",
].join("\r\n") + "\r\n", "utf8");

let files = 0, bytes = 0;
const bad: string[] = [];
const walk = (d: string): void => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    const s = statSync(p);
    if (s.isDirectory()) { walk(p); continue; }
    files++; bytes += s.size;
    if (/(^|[\\/])\.env(\.|$)|api key/i.test(p)) bad.push(p);
    if (/\.sqlite(-wal|-shm)?$/i.test(p) && !/baseline\.sqlite$/.test(p)) bad.push(p);
    if (/\.hwpx$/i.test(p) && !/node_modules/.test(p)) bad.push(p);
    if (/\.(ts|js|mjs|json|md|txt|bat|html|css)$/.test(n) && !/node_modules/.test(p) && looksLikeServiceKey(readFileSync(p, "latin1"))) bad.push(p);
  }
};
walk(out);
console.log(`꾸러미: ${out}\n파일 ${files}개, ${(bytes / 1e6).toFixed(1)}MB`);
if (bad.length) { console.error("금지 파일/키 패턴 발견:", bad); process.exit(1); }
