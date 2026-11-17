# 1.edu_producer.py
# 模块开发——在线教育数据的生成（教材 8.4）
# 作用：循环调用 edu_common 的模拟数据生成器，把答题数据实时写入 Kafka 的 spark-edu Topic。
# 对应教材文件 8-2 KafkaProducer.py，只是把 kafka-python 的 KafkaClient 换成了封装更好的 KafkaProducer。

import json
import time
import sys

from kafka import KafkaProducer

from edu_common import KAFKA_BOOTSTRAP, KAFKA_TOPIC, explain_record, mock_answer_record

SEND_INTERVAL = 0.5          # 每 0.5 秒发送一条（教材演示节奏）
PRINT_EVERY = 20             # 每发送 20 条打印一次，避免刷屏


def build_producer(retries=10):
    """Kafka 尚未启动时重试连接，避免脚本一启动就挂掉"""
    for i in range(retries):
        try:
            return KafkaProducer(
                bootstrap_servers=[KAFKA_BOOTSTRAP],
                acks=1,
                retries=3,
                linger_ms=50,
                value_serializer=lambda v: json.dumps(v, ensure_ascii=False).encode("utf-8"),
            )
        except Exception as e:
            print("[WARN] 连接 Kafka 失败({}/{}): {}，2 秒后重试...".format(i + 1, retries, e))
            time.sleep(2)
    raise RuntimeError("无法连接 Kafka: {}".format(KAFKA_BOOTSTRAP))


def main():
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 0   # 0 表示一直发；>0 表示发够 limit 条就退出
    total = 0
    abnormal = 0

    print("开始向 Kafka 发送在线教育答题数据...")
    print("bootstrap_servers={}, topic={}".format(KAFKA_BOOTSTRAP, KAFKA_TOPIC))
    producer = build_producer()

    try:
        while True:
            data = mock_answer_record()          # 默认 5% 概率产生异常数据
            producer.send(KAFKA_TOPIC, value=data)

            total += 1
            reasons = explain_record(data)
            if reasons:
                abnormal += 1
                print("[{}] 异常数据 -> {} | 原因: {}".format(total, data, ",".join(reasons)))
            elif total % PRINT_EVERY == 0:
                producer.flush()
                print("[{}] 正常数据 -> 学生:{} 题目:{} 分数:{} 累计正常:{} 累计异常:{}".format(
                    total, data["student_id"], data["question_id"], data["score"],
                    total - abnormal, abnormal))

            if limit and total >= limit:
                break
            time.sleep(SEND_INTERVAL)
    except KeyboardInterrupt:
        print("\n停止发送")
    finally:
        producer.flush()
        producer.close()
        print("本次共发送 {} 条，其中异常 {} 条（异常占比 {:.2f}%）".format(
            total, abnormal, (abnormal * 100.0 / total) if total else 0))


if __name__ == "__main__":
    main()
