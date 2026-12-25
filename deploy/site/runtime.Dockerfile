# 网站程序的运行环境：Python 和依赖。程序本身在版本文件夹里，运行时挂载，所以平时更新不用重新下载这一份。
# 编号由本文件和 runtime-requirements.txt 的内容算出，改动任何一个都会产生新的运行环境。
FROM python@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY runtime-requirements.txt ./
RUN python -m pip install --no-cache-dir --only-binary :all: -r runtime-requirements.txt && useradd --create-home --uid 10001 platform-api
USER platform-api
EXPOSE 8000
