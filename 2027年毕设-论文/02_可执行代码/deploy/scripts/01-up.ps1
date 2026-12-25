# 运行位置：宿主机（Windows + Docker Desktop，单机路线 B）
# 启动形态 A（全容器实验环境）
# 用法：pwsh -File .\scripts\01-up.ps1 [-Rebuild]
param([switch]$Rebuild)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "[i] 已从 .env.example 生成 .env" -ForegroundColor Yellow
}

Write-Host "[1/4] 构建并启动容器..." -ForegroundColor Cyan
$composeArgs = @("compose", "up", "-d")
if ($Rebuild) { $composeArgs += "--build" }
docker @composeArgs
if ($LASTEXITCODE -ne 0) { throw "docker compose up 失败" }

Write-Host "[2/4] 等待 Kafka 与 MySQL 健康..." -ForegroundColor Cyan
$deadline = (Get-Date).AddSeconds(180)
do {
    Start-Sleep -Seconds 5
    # 用 go template 取纯文本：不同 compose 版本 --format json 的结构不一致
    $status = docker compose ps --format "{{.Service}}`t{{.Health}}"
    $kafkaOk = $status | Where-Object { $_ -match '^kafka\b.*healthy' }
    $mysqlOk = $status | Where-Object { $_ -match '^mysql\b.*healthy' }
    Write-Host ("    kafka={0} mysql={1}" -f [bool]$kafkaOk, [bool]$mysqlOk)
} while ((-not $kafkaOk -or -not $mysqlOk) -and (Get-Date) -lt $deadline)

if (-not $kafkaOk) { Write-Warning "Kafka 未在 180s 内 healthy，查看：docker compose logs kafka" }
if (-not $mysqlOk) { Write-Warning "MySQL 未在 180s 内 healthy，查看：docker compose logs mysql" }

Write-Host "[3/4] 创建主题..." -ForegroundColor Cyan
& "$PSScriptRoot\04-init-topics.ps1"

Write-Host "[4/4] 入口地址" -ForegroundColor Green
Write-Host "    模拟站点  http://127.0.0.1:8080"
Write-Host "    Kafka UI  http://127.0.0.1:9000"
Write-Host "    MySQL     127.0.0.1:3306  db=logdet"
Write-Host ""
Write-Host "下一步：pwsh -File .\scripts\05-smoke.ps1    # 制造流量并验证链路"
