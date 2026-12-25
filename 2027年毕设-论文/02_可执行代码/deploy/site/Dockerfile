# 运行位置：宿主机（Docker Desktop 单机路线 B，容器构建）
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    TZ=Asia/Shanghai

WORKDIR /app

RUN pip install --no-cache-dir flask==3.0.3 waitress==3.0.0

COPY app.py .

# 以 root 运行：演示环境里日志卷由 root 创建，用非 root 反而要处理卷权限，
# 正式环境应改为非 root + 预创建目录并 chown。论文 6.2 可写这一句权衡。
EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/').status==200 else 1)"

CMD ["python", "-u", "app.py"]
