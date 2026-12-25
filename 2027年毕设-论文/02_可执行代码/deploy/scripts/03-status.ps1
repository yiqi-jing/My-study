# 运行位置：宿主机（Windows + Docker Desktop，单机路线 B）
# 环境自检：容器状态、主题、各表行数、日志是否在增长
$ErrorActionPreference = "Continue"
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "=== 1. 容器 ===" -ForegroundColor Cyan
docker compose ps

Write-Host "`n=== 2. 主题 ===" -ForegroundColor Cyan
docker compose exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list 2>$null

Write-Host "`n=== 3. 主题积压（LAG 应接近 0）===" -ForegroundColor Cyan
docker compose exec -T kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --all-groups --describe 2>$null

Write-Host "`n=== 4. MySQL 表行数 ===" -ForegroundColor Cyan
docker compose exec -T mysql mysql -ulogdet -plogdet_2027 logdet -e @"
SELECT 'alert' AS t, COUNT(*) AS n FROM alert
UNION ALL SELECT 'incident', COUNT(*) FROM incident
UNION ALL SELECT 'attack_chain', COUNT(*) FROM attack_chain
UNION ALL SELECT 'chain_stage', COUNT(*) FROM chain_stage
UNION ALL SELECT 'review', COUNT(*) FROM review
UNION ALL SELECT 'groundtruth_event', COUNT(*) FROM groundtruth_event;
"@ 2>$null

Write-Host "`n=== 5. 日志滚动情况 ===" -ForegroundColor Cyan
docker compose exec -T nginx sh -c "ls -l /var/log/nginx/ && tail -n 3 /var/log/nginx/access.log" 2>$null

Write-Host "`n=== 6. Filebeat 是否报错 ===" -ForegroundColor Cyan
docker compose logs --tail 15 filebeat 2>$null
