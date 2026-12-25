import json
import time
import random
from datetime import datetime
from kafka import KafkaProducer

# 配置 Kafka 生产者
producer = KafkaProducer(
    bootstrap_servers=['192.168.88.151:9092'],
    value_serializer=lambda v: json.dumps(v).encode('utf-8')
)

scenics = [
    {"code": "S001", "name": "漓江", "city": "桂林"},
    {"code": "S002", "name": "德天瀑布", "city": "崇左"},
    {"code": "S003", "name": "银滩", "city": "北海"},
    {"code": "S004", "name": "青秀山", "city": "南宁"},
    {"code": "S005", "name": "涠洲岛", "city": "北海"}
]
ticket_types = ["成人", "儿童", "优待票"]

print("开始向 Kafka 发送模拟客流数据...")
try:
    while True:
        # 随机挑选一个景区
        scenic = random.choice(scenics)
        
        # 默认正常数据
        in_count = random.randint(1, 50)
        tag = "正常"
        in_time_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        scenic_code = scenic["code"]
        
        # 5% 概率产生异常数据
        if random.random() < 0.05: 
            tag = "异常"
            anomaly_type = random.choice(["人数异常", "编码非法", "时间非法"])
            
            if anomaly_type == "人数异常":
                in_count = random.choice([-1, 0])
            elif anomaly_type == "编码非法":
                scenic_code = "S999"
            elif anomaly_type == "时间非法":
                in_time_str = "2026-13-45 99:99:99" # 非法的月份和小时
            
        data = {
            "record_id": f"R{int(time.time() * 1000)}",
            "scenic_code": scenic_code,
            "scenic_name": scenic["name"],
            "city": scenic["city"],
            "in_time": in_time_str,
            "ticket_type": random.choice(ticket_types),
            "in_count": in_count,
            "device_id": f"DEV-{random.randint(100, 105)}",
            "tag": tag
        }
        
        producer.send('guangxi-tour-stream', value=data)
        print(f"发送数据: {data}")
        time.sleep(0.5) # 每秒发2条
except KeyboardInterrupt:
    print("停止发送")
    producer.close()