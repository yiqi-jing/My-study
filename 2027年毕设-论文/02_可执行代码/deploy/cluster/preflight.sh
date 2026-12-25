#!/usr/bin/env bash
# 运行位置：VM（node1 / node2 / node3 各一份，上传后运行）
# =============================================================================
#  三节点集群自检（适配 /export/server 布局 · CentOS Stream 9）
#
#  目标环境：
#    node1 192.168.88.151   node2 192.168.88.152   node3 192.168.88.153
#    /export/server/{hadoop-3.4.1, spark, kafka, jdk1.8.0_441, mysql, python3}
#    Spark 为 spark-3.1.3-bin-without-hadoop（必须配 SPARK_DIST_CLASSPATH）
#
#  用法：每台机器各跑一遍
#    bash preflight.sh --peers node2,node3
# =============================================================================

set -uo pipefail

PEERS=""; OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --peers) PEERS="${2:-}"; shift 2 ;;
    --out)   OUT="${2:-}";   shift 2 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "未知参数: $1"; exit 2 ;;
  esac
done

PASS=0; WARN=0; FAIL=0
declare -a LINES=() TIPS=()
c_g=$'\033[32m'; c_y=$'\033[33m'; c_r=$'\033[31m'; c_b=$'\033[36m'; c_0=$'\033[0m'
[ -t 1 ] || { c_g=""; c_y=""; c_r=""; c_b=""; c_0=""; }
ok()   { PASS=$((PASS+1)); LINES+=("PASS  $*"); printf "  ${c_g}PASS${c_0}  %s\n" "$*"; }
warn() { WARN=$((WARN+1)); LINES+=("WARN  $*"); printf "  ${c_y}WARN${c_0}  %s\n" "$*"; }
bad()  { FAIL=$((FAIL+1)); LINES+=("FAIL  $*"); printf "  ${c_r}FAIL${c_0}  %s\n" "$*"; }
tip()  { TIPS+=("$*"); }
info() { printf "        %s\n" "$*"; }
sec()  { printf "\n${c_b}== %s ==${c_0}\n" "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }

# ------------------------------------------------------------ 0. 定位环境
SERVER_ROOT="${SERVER_ROOT:-/export/server}"
detect_dir() {  # 在 /export/server 下按前缀找目录
  find "$SERVER_ROOT" -maxdepth 1 -type d -name "$1*" 2>/dev/null | sort | tail -1
}
HADOOP_HOME="${HADOOP_HOME:-$(detect_dir hadoop-)}"
SPARK_HOME="${SPARK_HOME:-$(detect_dir spark)}"
KAFKA_HOME="${KAFKA_HOME:-$(detect_dir kafka)}"
JAVA_HOME="${JAVA_HOME:-$(detect_dir jdk)}"

sec "0. 环境定位（$SERVER_ROOT）"
info "HADOOP_HOME : ${HADOOP_HOME:-未找到}"
info "SPARK_HOME  : ${SPARK_HOME:-未找到}"
info "KAFKA_HOME  : ${KAFKA_HOME:-未找到}"
info "JAVA_HOME   : ${JAVA_HOME:-未找到}"
if [ -n "$SPARK_HOME" ] && [[ "$SPARK_HOME" == *without-hadoop* ]]; then
  info "Spark 发行版: without-hadoop（必须设置 SPARK_DIST_CLASSPATH）"
fi
[ -n "$HADOOP_HOME" ] && [ -n "$SPARK_HOME" ] && ok "四个组件目录齐全" || bad "有组件目录缺失，检查 $SERVER_ROOT"

# ------------------------------------------------------------ 1. 主机
sec "1. 主机与 /etc/hosts"
info "hostname : $(hostname 2>/dev/null || hostname -s)"
info "ip       : $(ip -4 -o addr show 2>/dev/null | awk '{print $2"="$4}' | grep -v '^lo=' | tr '\n' ' ')"
HC=$(grep -cE '^[0-9.]+\s+(node[0-9])' /etc/hosts 2>/dev/null || echo 0)
info "/etc/hosts 中 nodeN 映射条数 : $HC"
if [ "${HC:-0}" -ge 3 ]; then
  ok "/etc/hosts 已配三节点主机名"
  grep -E '^[0-9.]+\s+(node[0-9])' /etc/hosts | sed 's/^/        /'
else
  bad "/etc/hosts 缺少 node1/2/3 映射 → Hadoop/YARN 全靠主机名通信，必须补"
  tip "在每台 /etc/hosts 加：192.168.88.151 node1 / .152 node2 / .153 node3"
fi

# ------------------------------------------------------------ 2. CentOS 安全
sec "2. CentOS 安全策略（防火墙 / SELinux）"
if have firewall-cmd; then
  if systemctl is-active --quiet firewalld 2>/dev/null; then
    warn "firewalld 正在运行 —— 会拦跨机访问，需放行端口或直接关掉（内网实验环境）"
    info "放行示例：firewall-cmd --permanent --add-port={9092,8020,9870,8088,16010,3306}/tcp && firewall-cmd --reload"
    for p in 9092 8020 8088 9870; do
      firewall-cmd --query-port=$p/tcp >/dev/null 2>&1 && info "  $p/tcp 已放行" || info "  $p/tcp 未放行"
    done
  else
    ok "firewalld 未运行"
  fi
else
  info "无 firewall-cmd，跳过"
fi
if have getenforce; then
  SE=$(getenforce 2>/dev/null || echo Unknown)
  info "SELinux : $SE"
  [ "$SE" = "Disabled" ] && ok "SELinux 已关闭" || warn "SELinux=$SE，可能拦截自定义端口与目录读写"
fi

# ------------------------------------------------------------ 3. 时钟
sec "3. 时钟同步"
if have timedatectl; then
  SYNC=$(timedatectl show -p NTPSynchronized --value 2>/dev/null || echo unknown)
  info "NTP 同步 : $SYNC"
  [ "$SYNC" = "yes" ] && ok "时钟已同步" || warn "时钟未同步 → Kafka 超时、Spark 事件时间窗口错乱"
else
  info "now : $(date '+%F %T')"
fi
info "时区 : $(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null || echo '?')"

# ------------------------------------------------------------ 4. Java
sec "4. Java"
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"
if have java; then
  JV=$(java -version 2>&1 | head -1)
  info "java : $JV"
  JMAJ=$(java -version 2>&1 | head -1 | sed -E 's/.*version "([0-9]+)\.([0-9]+).*/\1 \2/' | awk '{print ($1=="1")?$2:$1}')
  info "JAVA_HOME : $JAVA_HOME"
  if [ "${JMAJ:-0}" = "8" ]; then
    ok "Java 8 —— 与 Spark 3.1.3 匹配"
  elif [ "${JMAJ:-0}" -ge 11 ] 2>/dev/null; then
    warn "Java ${JMAJ}：Spark 3.1.3 官方支持 8/11，但 Hadoop 3.4 用 11 更稳；团队统一即可"
  else
    bad "Java 版本 ${JMAJ} 不适用于 Spark 3.1.3"
  fi
else
  bad "未找到 java（JAVA_HOME=$JAVA_HOME）"
fi

# ------------------------------------------------------------ 5. Hadoop
sec "5. Hadoop / HDFS"
export HADOOP_HOME
export PATH="$HADOOP_HOME/bin:$HADOOP_HOME/sbin:$PATH"
if have hadoop; then
  info "hadoop : $(hadoop version 2>/dev/null | head -1)"
  ok "hadoop 命令可用"
else
  bad "hadoop 命令不可用（检查 /etc/profile 里的 PATH）"
fi

if have jps; then
  info "关键 Java 进程："
  jps 2>/dev/null | grep -E 'NameNode|DataNode|ResourceManager|NodeManager|JournalNode|QuorumPeerMain|Kafka' | sed 's/^/        /' || info "  （无 Hadoop/Kafka 进程）"
fi

if have hdfs; then
  if hdfs dfsadmin -report >/tmp/_hdfs_r 2>/dev/null; then
    LIVE=$(grep -c '^Name:' /tmp/_hdfs_r 2>/dev/null || echo 0)
    info "存活 DataNode : $LIVE"
    grep -E 'Configured Capacity|DFS Used%|DFS Remaining' /tmp/_hdfs_r 2>/dev/null | head -3 | sed 's/^/        /'
    if [ "${LIVE:-0}" -ge 1 ]; then
      ok "HDFS 可连，${LIVE} 个 DataNode 在线"
      REP=$(hdfs getconf -confKey dfs.replication 2>/dev/null || echo "?")
      info "dfs.replication : $REP"
      if [ "${LIVE}" -lt "${REP:-3}" ] 2>/dev/null; then
        warn "副本数($REP) > DataNode数($LIVE)，写文件会长期 under-replicated"
        tip "把 dfs.replication 改成 $LIVE（三台全起则可设 2 或 3）"
      fi
    else
      bad "HDFS 无存活 DataNode"
      tip "在 node1 执行 start-dfs.sh，再用 jps 确认有 NameNode/DataNode"
    fi
  else
    bad "hdfs dfsadmin 连接失败：NameNode 没起或 core-site.xml 地址不对"
    tip "检查 core-site.xml 的 fs.defaultFS 是否指向 192.168.88.151:8020"
  fi

  T="/tmp/_pre_$$"
  echo "preflight ok" > "$T"
  if hdfs dfs -mkdir -p /app/logdet >/dev/null 2>&1 && hdfs dfs -put -f "$T" /app/logdet/.preflight >/dev/null 2>&1; then
    if hdfs dfs -cat /app/logdet/.preflight 2>/dev/null | grep -q "preflight ok"; then
      ok "HDFS 写入+读取自测通过（/app/logdet 可写）"
    else
      bad "HDFS 写入成功但读取失败"
    fi
    hdfs dfs -rm -f /app/logdet/.preflight >/dev/null 2>&1
  else
    bad "HDFS 写入失败（权限或空间）"
  fi
  rm -f "$T"
else
  bad "hdfs 命令不可用"
fi

# ------------------------------------------------------------ 6. YARN
sec "6. YARN"
if have yarn; then
  if yarn node -list >/tmp/_yarn 2>/dev/null; then
    TOTAL=$(sed -n '/Total Nodes/,$p' /tmp/_yarn 2>/dev/null | grep -c 'Node-Id' || echo 0)
    [ "$TOTAL" -eq 0 ] && TOTAL=$(grep -c 'Node-Id' /tmp/_yarn 2>/dev/null || echo 0)
    info "NodeManager 数 : ${TOTAL:-0}"
    if [ "${TOTAL:-0}" -ge 1 ]; then
      ok "YARN 可用（$TOTAL 个 NodeManager）"
      tip "若 Spark 提交后一直 ACCEPTED，先看 yarn node -list 是否有节点、内存是否够"
    else
      bad "YARN 没有可用 NodeManager"
      tip "在 node1 执行 start-yarn.sh；node2/node3 需有 NodeManager 进程"
    fi
  else
    bad "yarn 命令连接失败：ResourceManager 未启动"
  fi
else
  bad "yarn 命令不可用"
fi

# ------------------------------------------------------------ 7. Spark
sec "7. Spark（注意 bin-without-hadoop）"
export SPARK_HOME
export PATH="$SPARK_HOME/bin:$PATH"
if have spark-submit; then
  SV=$(spark-submit --version 2>&1 | grep -oE 'version [0-9]+\.[0-9]+\.[0-9]+' | head -1 | awk '{print $2}')
  SC=$(spark-submit --version 2>&1 | grep -oE 'Scala version [0-9.]+' | head -1 | awk '{print $3}')
  info "spark : ${SV:-未知}   scala : ${SC:-未知}"
  case "$SPARK_HOME" in
    *without-hadoop*)
      info "发行版 : bin-without-hadoop（不含 Hadoop 客户端 jar）"
      if [ -n "${SPARK_DIST_CLASSPATH:-}" ]; then
        ok "SPARK_DIST_CLASSPATH 已设置"
        info "  ${SPARK_DIST_CLASSPATH:0:120}..."
      else
        bad "SPARK_DIST_CLASSPATH 未设置 → Spark 读写 HDFS 会报 ClassNotFound / No FileSystem for scheme: hdfs"
        tip "在 /etc/profile 或 spark-env.sh 加："
        tip "  export SPARK_DIST_CLASSPATH=\$(${HADOOP_HOME}/bin/hadoop classpath)"
        tip "改完 source /etc/profile，再重开终端"
      fi
      ;;
    *)
      info "发行版 : 含 Hadoop 依赖"
      ;;
  esac
  # 连接器坐标必须与 Spark / Scala 对齐
  if [ -n "${SV:-}" ] && [ -n "${SC:-}" ]; then
    info "Kafka 连接器坐标应为："
    info "  org.apache.spark:spark-sql-kafka-0-10_${SC}:${SV}"
    tip "版本对不上会报 NoSuchMethodError 或 ClassNotFoundException: KafkaSourceProvider"
  fi
  [ -f "$SPARK_HOME/conf/spark-defaults.conf" ] && {
    info "spark-defaults.conf："
    grep -vE '^\s*#|^\s*$' "$SPARK_HOME/conf/spark-defaults.conf" | head -6 | sed 's/^/        /'
  }
  ok "spark-submit 可用"
else
  bad "spark-submit 不可用"
fi

# ------------------------------------------------------------ 8. Kafka
sec "8. Kafka"
export KAFKA_HOME
BS="${KAFKA_BOOTSTRAP:-192.168.88.151:9092}"
info "bootstrap : $BS"
if [ -n "$KAFKA_HOME" ] && [ -d "$KAFKA_HOME" ]; then
  KV=$(ls "$KAFKA_HOME"/libs/kafka_*.jar 2>/dev/null | head -1 | sed -E 's/.*kafka_2\.[0-9]+-([0-9.]+)\.jar/\1/')
  info "kafka 版本 : ${KV:-未知}"
  # 判断 KRaft 还是 ZooKeeper
  if [ -f "$KAFKA_HOME/config/kraft/server.properties" ]; then
    info "模式 : KRaft（config/kraft/server.properties 存在）"
  elif [ -f "$KAFKA_HOME/config/server.properties" ]; then
    info "模式 : ZooKeeper（config/server.properties）"
    if have jps && jps 2>/dev/null | grep -q QuorumPeerMain; then
      ok "ZooKeeper 进程在运行"
    else
      warn "未发现 ZooKeeper 进程 → Kafka 2.x 需要先起 zkServer.sh start"
    fi
  fi

  # advertised.listeners 是跨机失败头号原因
  SP=$( [ -f "$KAFKA_HOME/config/kraft/server.properties" ] && echo "$KAFKA_HOME/config/kraft/server.properties" || echo "$KAFKA_HOME/config/server.properties" )
  if [ -f "$SP" ]; then
    AD=$(grep -E '^\s*advertised\.listeners' "$SP" 2>/dev/null | tail -1)
    info "advertised.listeners : ${AD:-未显式配置（默认取 localhost，跨机必失败）}"
    if echo "${AD:-}" | grep -q 'localhost\|127\.0\.0\.1'; then
      bad "advertised.listeners 指向 localhost → 其它机器连不上"
      tip "改成 advertised.listeners=PLAINTEXT://192.168.88.151:9092（node1 的真实 IP）"
    elif [ -n "${AD:-}" ]; then
      ok "advertised.listeners 不是 localhost"
    fi
  fi

  KBS="$KAFKA_HOME/bin"
  if [ -x "$KBS/kafka-broker-api-versions.sh" ]; then
    if "$KBS/kafka-broker-api-versions.sh" --bootstrap-server "$BS" >/dev/null 2>&1; then
      ok "Kafka broker 可达（$BS）"
      info "现有主题："
      "$KBS/kafka-topics.sh" --bootstrap-server "$BS" --list 2>/dev/null | head -10 | sed 's/^/        /'
    else
      bad "无法连接 Kafka（$BS）"
      tip "先起 broker：$KBS/kafka-server-start.sh -daemon config/server.properties"
    fi
  fi
else
  bad "未找到 KAFKA_HOME"
fi

# ------------------------------------------------------------ 9. MySQL
sec "9. MySQL（node1）"
if have mysql; then
  info "mysql client : $(mysql --version 2>/dev/null | head -1)"
  if systemctl is-active --quiet mysqld 2>/dev/null || systemctl is-active --quiet mysql 2>/dev/null; then
    ok "MySQL 服务在运行"
    if mysql -uroot -e 'SHOW DATABASES;' >/dev/null 2>&1; then
      ok "root 免密/空密码可登录"
      mysql -uroot -e "SHOW DATABASES LIKE 'logdet';" 2>/dev/null | grep -q logdet && ok "库 logdet 已存在" || warn "库 logdet 未创建"
    else
      info "root 需要密码（正常），请确认口令后再导入 schema"
    fi
  else
    warn "MySQL 服务未运行（systemctl start mysqld）"
  fi
else
  warn "未找到 mysql 客户端"
fi

# ------------------------------------------------------------ 10. Python
sec "10. Python（3.6 的版本上限很关键）"
PYC=""
for c in python3 python; do have $c && { PYC=$c; break; }; done
if [ -n "$PYC" ]; then
  PYV=$($PYC -V 2>&1 | awk '{print $2}')
  info "$PYC : $PYV"
  info "$PYC 路径 : $(command -v $PYC)"
  MAJ=$(echo "$PYV" | cut -d. -f1); MIN=$(echo "$PYV" | cut -d. -f2)
  if [ "${MAJ}" -eq 3 ] && [ "${MIN}" -eq 6 ]; then
    warn "Python 3.6：第三方库只能装到 2021 年前的版本"
    info "  可用上限：numpy 1.19.5 / pandas 1.1.5 / scikit-learn 1.0.2 / pyarrow 6.0.1"
    info "  Flask 只能是 2.0.3（3.x 需要 3.8+）"
    tip "建议单独建 venv，别污染 anaconda：python3 -m venv /export/server/venv-logdet"
  elif [ "${MAJ}" -eq 3 ] && [ "${MIN}" -ge 9 ]; then
    ok "Python ${PYV}：可用较新依赖"
  fi
  $PYC -c "import pyspark; print('pyspark', pyspark.__version__)" 2>/dev/null || warn "pyspark 未安装"
  $PYC -c "import sklearn; print('sklearn', sklearn.__version__)" 2>/dev/null || warn "scikit-learn 未安装"
  $PYC -c "import kafka; print('kafka-python', kafka.__version__)" 2>/dev/null || warn "kafka-python 未安装"
else
  bad "未找到 python3"
fi

# ------------------------------------------------------------ 11. SSH
sec "11. 节点间 SSH 免密"
if [ -n "$PEERS" ]; then
  IFS=',' read -ra PL <<< "$PEERS"
  for p in "${PL[@]}"; do
    p=$(echo "$p" | xargs); [ -z "$p" ] && continue
    if ping -c1 -W2 "$p" >/dev/null 2>&1; then ok "ping $p"; else bad "ping 不通 $p"; fi
    if timeout 6 ssh -o BatchMode=yes -o StrictHostKeyChecking=no "$p" 'echo ok' >/dev/null 2>&1; then
      ok "ssh 免密 $p"
    else
      warn "ssh 免密 $p 不可用（Hadoop 启停脚本依赖它）"
      tip "ssh-keygen -t rsa 后 ssh-copy-id $p"
    fi
    if have timeout && timeout 2 bash -c ": </dev/tcp/$p/9092" 2>/dev/null; then
      ok "tcp $p:9092 可达"
    fi
  done
else
  info "未指定 --peers，跳过（建议：--peers node2,node3）"
fi

# ------------------------------------------------------------ 12. 端口/磁盘
sec "12. 端口与磁盘"
if have ss; then
  ss -lntp 2>/dev/null | awk 'NR==1 || /:(22|2181|9092|8020|9870|8088|8032|16010|3306)\b/' | sed 's/^/        /'
fi
df -h 2>/dev/null | awk 'NR==1 || /^\/dev/' | sed 's/^/        /'
FREE=$(df -BG --output=avail / 2>/dev/null | tail -1 | tr -dc '0-9')
[ -n "${FREE:-}" ] && { [ "$FREE" -ge 40 ] && ok "根分区剩余 ${FREE} GB" || warn "根分区仅 ${FREE} GB，数据湖与实验产物会撑爆"; }

# ------------------------------------------------------------ 汇总
sec "汇总"
printf "  PASS=%d  WARN=%d  FAIL=%d\n" "$PASS" "$WARN" "$FAIL"
if [ ${#TIPS[@]} -gt 0 ]; then
  echo
  echo "需要处理的关键点："
  printf '  - %s\n' "${TIPS[@]}" | awk '!seen[$0]++'
fi
echo
if [ "$FAIL" -eq 0 ]; then
  echo "基线可用。下一步：建 HDFS 目录 + Kafka 主题 + MySQL 库，然后跑 Spark 冒烟。"
else
  echo "有 $FAIL 项 FAIL，先修再往下走。优先顺序："
  echo "  1) /etc/hosts 与 SSH 免密 → 2) HDFS 可写 → 3) YARN 有节点 → 4) Kafka 可达 → 5) SPARK_DIST_CLASSPATH"
fi

if [ -n "$OUT" ]; then
  { echo "# preflight @ $(date '+%F %T') host=$(hostname)"
    printf '%s\n' "${LINES[@]}"
    echo "SUMMARY PASS=$PASS WARN=$WARN FAIL=$FAIL"; } > "$OUT"
  echo; echo "已写入：$OUT"
fi
exit 0