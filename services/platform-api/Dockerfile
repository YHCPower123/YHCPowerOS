FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY services/platform-api/pyproject.toml ./pyproject.toml
COPY services/platform-api/src ./src

RUN python -m pip install --no-cache-dir . \
    && useradd --create-home --uid 10001 platform-api

USER platform-api

EXPOSE 8000

CMD ["python", "-m", "uvicorn", "yhcpower_platform.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]
