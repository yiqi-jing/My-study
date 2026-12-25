#!/usr/bin/env bash
# 运行位置：宿主机（WSL，单机路线 A）
# 停止路线 A 的全部组件（不删数据）
set -uo pipefail

echo "[1] 停采集器与站点"
pkill -f "tail_to_kafka.py" 2>/dev/null && echo "  tailers stopped"
pkill -f "python.*app\.py" 2>/dev/null && echo "  site stopped"

echo "[2] 停 nginx"
sudo service nginx stop 2>/dev/null || true

echo "[3] 停 Kafka"
KAFKA_HOME="${KAFKA_HOME:-$HOME/opt/kafka_2.13-3.9.0}"
"$KAFKA_HOME/bin/kafka-server-stop.sh" 2>/dev/null || true
sleep 3

echo "[4] 停 MySQL（可选，注释掉可保留）"
# sudo service mysql stop

echo "[done]"
