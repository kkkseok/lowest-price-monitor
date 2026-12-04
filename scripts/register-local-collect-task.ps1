# 자체 크롤러 채널(collector='crawler') 정기 수집을 Windows 작업 스케줄러에 등록한다.
#
# 왜 로컬인가: 네이버·쇼핑몰 다수가 해외 IP(GitHub Actions)를 차단해, 국내 IP인 이 PC에서 돌아야 한다.
# 쿠팡(Bright Data)과 품절 확인 대상 14개 사이트(사이트 규칙 remote)는 GitHub Actions가 매일 06:00 KST에 수집한다.
# 여기서는 그 밖의 크롤러 사이트만(--sites=local) 돈다 — 같은 사이트를 두 번 받지 않게.
#
# 사용 (PowerShell, 저장소 루트에서):
#   .\scripts\register-local-collect-task.ps1               # 매일 06:00 등록
#   .\scripts\register-local-collect-task.ps1 -At 09:00     # 시각 지정
#   .\scripts\register-local-collect-task.ps1 -Remove       # 등록 해제
#
# PC가 켜져 있어야 돈다. 놓친 실행은 다음 로그온 때 한 번 따라잡는다(StartWhenAvailable).
# 로그는 logs\collect-crawler.log 에 덧붙인다.

param(
  [string]$At = '06:00',
  [string]$TaskName = 'lowest-price-monitor crawler collect',
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'

if ($Remove) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Output "등록 해제: $TaskName"
  return
}

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not (Test-Path (Join-Path $repo '.env.local'))) {
  throw ".env.local 이 없습니다 ($repo). 수집은 .env.local의 Supabase 키로 DB에 기록합니다."
}
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$logDir = Join-Path $repo 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'collect-crawler.log'

# cmd /c 로 감싸 표준출력·에러를 로그 파일에 덧붙인다
$cmdArgs = "/c cd /d `"$repo`" && `"$npm`" run collect:crawler -- --sites=local >> `"$log`" 2>&1"
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $cmdArgs -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 5) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description '최저가 모니터 — 자체 크롤러 채널 수집 (국내 IP 필요)' -Force | Out-Null

Write-Output "등록 완료: '$TaskName' 매일 $At — 로그: $log"
Write-Output "지금 한 번 실행: Start-ScheduledTask -TaskName '$TaskName'"
