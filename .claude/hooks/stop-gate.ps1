# Stop 훅: app/package.json이 있으면 lint -> typecheck -> test 를 실행하고, 실패하면 종료를 막아 수정 작업으로 되돌린다.
# 같은 원인으로 3회 연속 실패하면 계획.md 7.2의 BLOCKED 규칙에 따라 통과시키고 로그.md에 기록한다.
# (이 파일은 UTF-8 BOM으로 저장해야 PowerShell 5.1에서 한글이 깨지지 않는다)
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$utf8 = New-Object Text.UTF8Encoding($false)
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$app = Join-Path $root 'app'
if (-not (Test-Path (Join-Path $app 'package.json'))) { exit 0 }

$counter = Join-Path $PSScriptRoot '.fail-count'
Push-Location $app
$out = ''
$failed = $false
$scripts = (Get-Content package.json -Raw -Encoding UTF8 | ConvertFrom-Json).scripts
foreach ($s in @('lint', 'typecheck', 'test')) {
  if ($scripts.$s) {
    $out += (& npm run $s 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) { $failed = $true; break }
  }
}
Pop-Location

if (-not $failed) { if (Test-Path $counter) { Remove-Item $counter }; exit 0 }

# 같은 원인 판정: 실패 출력 마지막 5줄의 해시. 원인이 바뀌었거나 2시간 넘게 지났으면 카운트를 1로 되돌린다.
$tailLines = @($out -split "`n" | Where-Object { $_.Trim() } | Select-Object -Last 5)
$sha = [Security.Cryptography.SHA1]::Create()
$hash = ([BitConverter]::ToString($sha.ComputeHash($utf8.GetBytes(($tailLines -join "`n"))))).Replace('-', '')
$n = 1
if ((Test-Path $counter) -and (((Get-Date) - (Get-Item $counter).LastWriteTime).TotalHours -lt 2)) {
  $prev = (Get-Content $counter -Raw).Trim().Split('|')
  if ($prev[0] -eq $hash) { $n = [int]$prev[1] + 1 }
}
[IO.File]::WriteAllText($counter, "$hash|$n", $utf8)

if ($n -ge 3) {
  Remove-Item $counter
  $msg = "`n## $(Get-Date -Format 'yyyy-MM-dd HH:mm') [BLOCKED] 린트/타입체크/테스트가 같은 원인으로 3회 연속 실패해 Stop 훅이 통과시킴`n마지막 출력:`n$($tailLines -join "`n")`n"
  [IO.File]::AppendAllText((Join-Path $root '로그.md'), $msg, $utf8)
  [IO.File]::AppendAllText((Join-Path $root 'progress.md'), "`n- [BLOCKED] 3회 연속 실패, 로그.md 참조.`n", $utf8)
  exit 0
}
$tail = ($out -split "`n" | Select-Object -Last 25) -join "`n"
[Console]::Error.WriteLine("린트/타입체크/테스트 실패($n/3). 수정 후 다시 완료 보고하세요.`n$tail")
exit 2
