# Backend FastAPI (multi-arch: corre em ARM64 da VM Oracle e em x86)
FROM python:3.12-slim

WORKDIR /app

# Ferramentas de build para bcrypt/cryptography quando não há wheel
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc libffi-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# A BD vive num volume persistente montado aqui (ver DATABASE_URL)
RUN mkdir -p /app/data

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
