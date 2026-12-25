#!/usr/bin/env bash
# 运行位置：宿主机（WSL，单机路线 A）
# 演示：四个攻击源并行，20 秒内在时间线上形成一条完整链
# 用法：bash 02_可执行代码/deploy/scripts/demo_attack.sh [target]
set -uo pipefail

PROJ="${PROJ:-/mnt/f/My-study/2027年毕设-论文/02_可执行代码}"
PY="${PY:-$HOME/venvs/logdet/bin/python}"
TARGET="${1:-http://127.0.0.1:8080}"
cd "$PROJ/deploy" || exit 1

echo "[demo] target=$TARGET  真值写入 data/groundtruth/self.jsonl"

"$PY" scripts/sim_attacks.py --target "$TARGET" --src-ip 127.0.0.2 \
      --scenario scan --count 60 >/dev/null 2>&1 &
"$PY" scripts/sim_attacks.py --target "$TARGET" --src-ip 127.0.0.3 \
      --scenario brute --count 20 >/dev/null 2>&1 &
"$PY" scripts/sim_attacks.py --target "$TARGET" --src-ip 127.0.0.4 \
      --scenario unauth >/dev/null 2>&1 &
"$PY" scripts/sim_attacks.py --target "$TARGET" --src-ip 127.0.0.5 \
      --scenario sqli >/dev/null 2>&1 &

wait
echo "[demo] 完成。等 15 秒后查看告警："
echo "  kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic alert-events --max-messages 5"
echo "  mysql -ulogdet -plogdet_2027 logdet -e 'select src_ip,category,rule_id,severity,ts from alert order by ts desc limit 10'"
