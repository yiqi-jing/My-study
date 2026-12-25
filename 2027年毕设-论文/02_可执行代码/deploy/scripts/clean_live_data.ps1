<#
.SYNOPSIS
  清理 logdet 实时演示的 MySQL 运行数据（宿主机执行，自动 ssh 到 node1）。
.DESCRIPTION
  默认 dry-run：只查看各表行数与清理计划；-Execute 才真正清空，执行前自动 mysqldump 备份。
  保留 suppression_rule 配置；Kafka / HDFS / 宿主机日志不动。

  例：
    powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\clean_live_data.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File 02_可执行代码\deploy\scripts\clean_live_data.ps1 -Execute
#>
[CmdletBinding()]
param(
  [string]$Node1 = 'node1',
  [switch]$Execute,
  [switch]$NoBackup,
  [switch]$IncludeConfig,
  [switch]$Force
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$localScript = Join-Path $here 'clean_logdet_db.py'
$remoteScript = '/export/logdet/deploy/scripts/clean_logdet_db.py'
$remotePy = '/export/server/venv-logdet/bin/python'

Write-Host ''
Write-Host '  LogDet · 清理 MySQL 运行数据' -ForegroundColor Cyan
Write-Host ('  mode=' + $(if ($Execute) { 'EXECUTE（会先备份再清空）' } else { 'DRY-RUN（只看不动）' })) -ForegroundColor DarkGray

# 1) 检查宿主机相关端口/进程是否还在跑
$busyHost = @()
try {
  $busyHost = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in @(8000, 8080, 8765) })
} catch {}
$feedProcs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -match 'live_feed\.py|sim_attacks\.py|tail_to_kafka\.py|live_web_server\.py' })
# 2) 检查 node1 的常驻进程
$remoteBusyRaw = (& ssh -o BatchMode=yes -o ConnectTimeout=10 $Node1 "ps -eo args | grep -E 'live_dashboard_api.py|live_chain_updater.py|alerts_to_mysql.py' | grep -v grep | wc -l" 2>$null | Out-String).Trim()
$remoteBusy = 0
if ($remoteBusyRaw -match '\d+') { $remoteBusy = [int]$Matches[0] }
$busy = ($busyHost.Count -gt 0) -or ($feedProcs.Count -gt 0) -or ($remoteBusy -gt 0)
if ($busy) {
  Write-Host '[!] 检测到服务/流量进程仍在运行：' -ForegroundColor Yellow
  if ($busyHost.Count -gt 0) { Write-Host ('    宿主机端口: ' + (($busyHost | ForEach-Object { $_.LocalPort }) -join ', ')) -ForegroundColor Yellow }
  if ($feedProcs.Count -gt 0) { Write-Host ('    宿主机进程: ' + (($feedProcs | ForEach-Object { $_.ProcessId }) -join ', ')) -ForegroundColor Yellow }
  if ($remoteBusy -gt 0) { Write-Host ('    node1 常驻进程数: ' + $remoteBusy) -ForegroundColor Yellow }
  Write-Host '    请先停掉 start_live_dashboard 相关任务与 YARN 流作业（yarn application -kill）。' -ForegroundColor Yellow
  if ($Execute -and -not $Force) { Write-Host '[停止] 未清理。确认要强制请加 -Force。' -ForegroundColor Red; exit 2 }
}

# 3) 同步清理脚本并执行
& scp -q -o BatchMode=yes $localScript ($Node1 + ':' + $remoteScript)
if ($LASTEXITCODE -ne 0) { Write-Host '[失败] scp clean_logdet_db.py 到 node1 失败。' -ForegroundColor Red; exit 1 }
$remoteArgs = @($remoteScript)
if ($Execute) { $remoteArgs += '--execute' }
if ($NoBackup) { $remoteArgs += '--no-backup' }
if ($IncludeConfig) { $remoteArgs += '--include-config' }
$cmd = $remotePy + ' ' + ($remoteArgs -join ' ')
$out = & ssh -o BatchMode=yes $Node1 $cmd 2>&1 | Out-String
Write-Host $out
$rc = $LASTEXITCODE
if ($rc -eq 0) { Write-Host '[ok] 完成。' -ForegroundColor Green } else { Write-Host ('[失败] remote exit=' + $rc) -ForegroundColor Red }
exit $rc
