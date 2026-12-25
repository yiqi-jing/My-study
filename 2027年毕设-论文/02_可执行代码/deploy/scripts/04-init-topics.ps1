# 运行位置：宿主机（Windows + Docker Desktop，单机路线 B）
# 创建主题（幂等，可反复执行）
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

$topics = @("web-access", "web-login", "alert-events", "attack-chain")
$retention = 259200000  # 72h，与 Kafka broker 配置一致

foreach ($t in $topics) {
    docker compose exec -T kafka /opt/kafka/bin/kafka-topics.sh `
        --bootstrap-server localhost:9092 `
        --create --if-not-exists `
        --topic $t `
        --partitions 3 `
        --replication-factor 1 `
        --config retention.ms=$retention 2>&1 | Out-Null
    Write-Host ("  created/checked: {0}" -f $t)
}

Write-Host "`n当前主题：" -ForegroundColor Cyan
docker compose exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --describe
