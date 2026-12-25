import os
from scrapy import cmdline
from pathlib import Path

# 切换到项目根目录（根据实际路径修改）
os.chdir(str(Path(__file__).resolve().parents[1]))

# 执行爬虫命令
cmdline.execute('scrapy crawl book'.split())

# from scrapy import cmdline