#!/usr/bin/env bash
# 运行位置：宿主机（WSL，单机路线 A）
# 路线 A 一键启动：Kafka + MySQL + 站点 + nginx + 两个采集器
# 用法：bash 02_可执行代码/deploy/scripts/start_all.sh
set -uo pipefail

KAFKA_HOME="${KAFKA_HOME:-$HOME/opt/kafka_2.13-3.9.0}"
PROJ="${PROJ:-/mnt/f/My-study/2027年毕设-论文/02_可执行代码}"
LOG_DIR="${LOG_DIR:-/tmp/logdet}"
PY="${PY:-$HOME/venvs/logdet/bin/python}"

mkdir -p "$LOG_DIR"

echo "=== 1. MySQL ==="
sudo service mysql status >/dev/null 2>&1 || sudo service mysql start
sleep 2

echo "=== 2. Kafka ==="
if ! pgrep -f "kafka.Kafka" >/dev/null 2>&1; then
    "$KAFKA_HOME/bin/kafka-server-start.sh" -daemon "$KAFKA_HOME/config/kraft/server.properties"
    for i in $(seq 1 30); do
        sleep 1
        "$KAFKA_HOME/bin/kafka-broker-api-versions.sh" --bootstrap-server localhost:9092 >/dev/null 2>&1 && break
    done
fi
"$KAFKA_HOME/bin/kafka-topics.sh" --bootstrap-server localhost:9092 --list | tr '\n' ' '
echo ""

echo "=== 3. 站点 ==="
if ! pgrep -f "python.*app\.py" >/dev/null 2>&1; then
    (cd "$PROJ/deploy/site" && LOG_DIR="$LOG_DIR" nohup "$PY" app.py >"$LOG_DIR/site.out" 2>&1 &)
    sleep 2
fi
curl -s -o /dev/null -w "  site: %{http_code}\n" http://127.0.0.1:8000/

echo "=== 4. nginx ==="
if ! pgrep -x nginx >/dev/null 2>&1; then
    sudo cp "$PROJ/deploy/nginx/nginx.local.conf" /etc/nginx/nginx.conf
    sudo nginx -t >/dev/null 2>&1 && sudo service nginx restart
fi
curl -s -o /dev/null -w "  nginx: %{http_code}\n" http://127.0.0.1:8080/

echo "=== 5. 采集器 ==="
if ! pgrep -f "tail_to_kafka.py --path $LOG_DIR/access.log" >/dev/null 2>&1; then
    (cd "$PROJ/deploy" && nohup "$PY" scripts/tail_to_kafka.py \
        --path "$LOG_DIR/access.log" --log-type access --topic web-access \
        >"$LOG_DIR/tail-access.out" 2>&1 &)
fi
if ! pgrep -f "tail_to_kafka.py --path $LOG_DIR/login.jsonl" >/dev/null 2>&1; then
    (cd "$PROJ/deploy" && nohup "$PY" scripts/tail_to_kafka.py \
        --path "$LOG_DIR/login.jsonl" --log-type login --topic web-login \
        >"$LOG_DIR/tail-login.out" 2>&1 &)
fi
sleep 1

echo "=== 状态 ==="
printf "  kafka   : "; pgrep -f "kafka.Kafka" >/dev/null && echo up || echo DOWN
printf "  mysql   : "; pgrep -x mysqld >/dev/null && echo up || echo DOWN
printf "  site    : "; pgrep -f "python.*app\.py" >/dev/null && echo up || echo DOWN
printf "  nginx   : "; pgrep -x nginx >/dev/null && echo up || echo DOWN
printf "  tailers : "; pgrep -fc "tail_to_kafka.py" || true

echo ""
echo "入口： http://127.0.0.1:8080    日志： $LOG_DIR"
echo "下一步：spark-submit --master 'local[4]' --packages org.apache.spark:spark-sql-kafka-0-10_2.12:3.5.3 --py-files $PROJ/spark_jobs/common.py $PROJ/spark_jobs/20_detect_rules.py"
