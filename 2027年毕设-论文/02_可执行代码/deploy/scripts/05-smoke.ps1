# 运行位置：宿主机（Windows + Docker Desktop，单机路线 B）
# 链路冒烟：造流量 -> 看 Kafka -> 确认可消费
# 这一步通过，说明 采集->解析->入队 正常，再去跑 Spark 作业
$ErrorActionPreference = "Continue"
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "[1/3] 正常流量（10 次）..." -ForegroundColor Cyan
for ($i = 1; $i -le 10; $i++) {
    try { Invoke-WebRequest -Uri "http://127.0.0.1:8080/product/$i" -UseBasicParsing -TimeoutSec 3 | Out-Null } catch {}
    try { Invoke-WebRequest -Uri "http://127.0.0.1:8080/search?q=test$i" -UseBasicParsing -TimeoutSec 3 | Out-Null } catch {}
}

Write-Host "[2/3] 攻击流量（scan+brute+sqli）..." -ForegroundColor Cyan
$py = (Get-Command python -ErrorAction SilentlyContinue)
if ($py) {
    python .\scripts\sim_attacks.py --target http://127.0.0.1:8080 --scenario all --count 30 --truth .\data\groundtruth\smoke.jsonl
} else {
    Write-Warning "未找到 python，跳过攻击模拟。可改用：docker compose run --rm attacker ..."
}

Write-Host "[3/3] 校验 Kafka 消费..." -ForegroundColor Cyan
Start-Sleep -Seconds 3
Write-Host "--- web-access 最近 3 条 ---"
docker compose exec -T kafka /opt/kafka/bin/kafka-console-consumer.sh `
    --bootstrap-server localhost:9092 --topic web-access --max-messages 3 --timeout-ms 15000 2>$null

Write-Host "`n--- web-login 最近 2 条 ---"
docker compose exec -T kafka /opt/kafka/bin/kafka-console-consumer.sh `
    --bootstrap-server localhost:9092 --topic web-login --max-messages 2 --timeout-ms 15000 2>$null

Write-Host "`n[ok] 若上面能看到日志行，说明采集链路通了。" -ForegroundColor Green
Write-Host "     打开 http://127.0.0.1:9000 可看主题与消息详情。"
