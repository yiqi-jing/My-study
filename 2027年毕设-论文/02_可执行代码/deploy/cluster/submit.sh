#!/usr/bin/env bash
# 运行位置：VM1（三节点集群，上传后运行）
# =============================================================================
#  集群提交助手（已适配你的环境）
#
#  实测环境：CentOS Stream 9 · Hadoop 3.4.1 · Spark 3.1.3(bin-without-hadoop)
#            Kafka（/export/server/kafka）· JDK 1.8.0_441
#            node1 192.168.88.151 / node2 .152 / node3 .153
#
#  ⚠ bin-without-hadoop 版本必须先设置 SPARK_DIST_CLASSPATH，
#    否则 Spark 读写 HDFS 会报 No FileSystem for scheme: hdfs
#
#  用法：
#    bash submit.sh smoke     # 冒烟：只读 Kafka 打印信封
#    bash submit.sh lake      # 入湖：Kafka → HDFS
#    bash submit.sh detect    # 规则检测 → 告警
#    MODEL_BUNDLE=/path/model_bundle.joblib bash submit.sh detect-models   # 模型/融合检测
# =============================================================================

set -uo pipefail

# --------------------------------------------------------------- 顶部配置
SERVER_ROOT="${SERVER_ROOT:-/export/server}"
SPARK_HOME="${SPARK_HOME:-$SERVER_ROOT/spark}"
HADOOP_HOME="${HADOOP_HOME:-$SERVER_ROOT/hadoop-3.4.1}"
JAVA_HOME="${JAVA_HOME:-$SERVER_ROOT/jdk1.8.0_441}"

KAFKA_BOOTSTRAP="${KAFKA_BOOTSTRAP:-192.168.88.151:9092}"
HDFS_BASE="${HDFS_BASE:-hdfs://node1:9000/app/logdet}"
JOBS_DIR="${JOBS_DIR:-$(cd "$(dirname "$0")/../../spark_jobs" && pwd)}"

# ⚠ 版本必须与集群实际一致：Spark 3.1.3 + Scala 2.12
SPARK_VER="${SPARK_VER:-3.1.3}"
SCALA_VER="${SCALA_VER:-2.12}"
KAFKA_PKG="org.apache.spark:spark-sql-kafka-0-10_${SCALA_VER}:${SPARK_VER}"

# 三台小机器：默认 shuffle 200 会把小数据切碎
SHUFFLE_PARTITIONS="${SHUFFLE_PARTITIONS:-12}"
EXECUTOR_MEM="${EXECUTOR_MEM:-1g}"
EXECUTOR_CORES="${EXECUTOR_CORES:-1}"
NUM_EXECUTORS="${NUM_EXECUTORS:-2}"
DRIVER_MEM="${DRIVER_MEM:-1g}"

export JAVA_HOME HADOOP_HOME SPARK_HOME
export PATH="$JAVA_HOME/bin:$HADOOP_HOME/bin:$SPARK_HOME/bin:$PATH"

# 关键：bin-without-hadoop 必须补 Hadoop 客户端 classpath
if [ -z "${SPARK_DIST_CLASSPATH:-}" ] && [ -x "$HADOOP_HOME/bin/hadoop" ]; then
  SPARK_DIST_CLASSPATH="$("$HADOOP_HOME/bin/hadoop" classpath 2>/dev/null)"
  export SPARK_DIST_CLASSPATH
fi



PY_FILES="$JOBS_DIR/common.py,$JOBS_DIR/feature_engineering.py,$JOBS_DIR/model_core.py,$JOBS_DIR/chain_core.py"

COMMON_CONF=(
  --master yarn
  --deploy-mode client
  --packages "$KAFKA_PKG"
  --py-files "$PY_FILES"
  --conf "spark.sql.shuffle.partitions=$SHUFFLE_PARTITIONS"
  --conf "spark.executor.memory=$EXECUTOR_MEM"
  --conf "spark.executor.cores=$EXECUTOR_CORES"
  --conf "spark.executor.instances=$NUM_EXECUTORS"
  --conf "spark.driver.memory=$DRIVER_MEM"
  --conf "spark.sql.session.timeZone=Asia/Shanghai"
  --conf "spark.yarn.maxAppAttempts=1"
  --conf "spark.pyspark.python=/export/server/venv-logdet/bin/python"
  --conf "spark.pyspark.driver.python=/export/server/venv-logdet/bin/python"
)

run() {
  local name="$1"; shift
  # 只在真正提交时校验：bin-without-hadoop 少了这段 classpath 必然读不到 HDFS
  if [ -z "${SPARK_DIST_CLASSPATH:-}" ]; then
    echo "[!] SPARK_DIST_CLASSPATH 为空：Spark 将无法访问 HDFS"
    echo "    先执行： export SPARK_DIST_CLASSPATH=\$($HADOOP_HOME/bin/hadoop classpath)"
    exit 1
  fi
  echo "=== 提交 $name ==="
  echo "bootstrap : $KAFKA_BOOTSTRAP"
  echo "hdfs base : $HDFS_BASE"
  echo "kafka pkg : $KAFKA_PKG"
  echo
  "$SPARK_HOME/bin/spark-submit" "${COMMON_CONF[@]}" "$@"
}

case "${1:-}" in
  smoke)
    shift
    run "smoke" "$JOBS_DIR/00_smoke.py" \
      --bootstrap "$KAFKA_BOOTSTRAP" --topic web-access --seconds 20
    ;;

  lake)
    shift
    run "to_lake" "$JOBS_DIR/10_to_lake.py" \
      --bootstrap "$KAFKA_BOOTSTRAP" \
      --lake "$HDFS_BASE/lake/events" \
      --checkpoint "$HDFS_BASE/checkpoint/to_lake" \
      --trigger "10 seconds"
    ;;

  detect)
    shift
    run "detect_rules" "$JOBS_DIR/20_detect_rules.py" \
      --bootstrap "$KAFKA_BOOTSTRAP" \
      --lake "$HDFS_BASE/lake/alerts" \
      --checkpoint "$HDFS_BASE/checkpoint/detect" \
      --sink "${DETECT_SINK:-parquet,kafka,console}" \
      --trigger "10 seconds"
    ;;

  detect-models)
    shift
    run "detect_models" "$JOBS_DIR/22_detect_models.py" \
      --bootstrap "$KAFKA_BOOTSTRAP" \
      --model-bundle "${MODEL_BUNDLE:-$HOME/models/model_bundle.joblib}" \
      --w1 "${W1:-0.30}" --tau-fused "${TAU_FUSED:-0.75}" --tau-model "${TAU_MODEL:-0.95}" \
      --lake "$HDFS_BASE/lake/alerts_fused" \
      --checkpoint "$HDFS_BASE/checkpoint/detect_models" \
      --sink "${DETECT_SINK:-parquet,kafka,console}" \
      --trigger "10 seconds"
    ;;

  *)
    cat <<EOF
用法：bash submit.sh <命令>

  smoke    冒烟测试（只需 Kafka 有数据）
  lake     入湖：web-access / web-login → HDFS Parquet
  detect   规则检测 → HDFS 告警 + 控制台
  detect-models  模型/融合检测（需 MODEL_BUNDLE 模型文件，默认 $HOME/models/model_bundle.joblib）

当前配置：
  SPARK_HOME = $SPARK_HOME
  HDFS_BASE  = $HDFS_BASE
  KAFKA_PKG  = $KAFKA_PKG

如与实际不符，改脚本顶部变量或用同名环境变量覆盖。
EOF
    exit 2
    ;;
esac