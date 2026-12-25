# 运行位置：宿主机（Windows + Docker Desktop，单机路线 B）
# 停止形态 A
# 用法：pwsh -File .\scripts\02-down.ps1 [-Purge]
#   -Purge 同时删除 Kafka/MySQL 数据卷（下次启动为干净环境，谨慎使用）
param([switch]$Purge)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

if ($Purge) {
    Write-Host "[!] 将删除 Kafka 与 MySQL 数据卷，数据不可恢复。" -ForegroundColor Red
    $ans = Read-Host "确认请输入 yes"
    if ($ans -ne "yes") { Write-Host "已取消。"; exit 0 }
    docker compose down -v
    Remove-Item -Recurse -Force .\data -ErrorAction SilentlyContinue
    Write-Host "[ok] 已清空。" -ForegroundColor Green
} else {
    docker compose down
    Write-Host "[ok] 容器已停止，数据卷保留。" -ForegroundColor Green
}
