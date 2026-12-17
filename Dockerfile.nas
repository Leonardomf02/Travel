# Imagem do Travel para a NAS QNAP do Pedro (TS-431KX, ARMv7).
#
# Uma imagem só: o FastAPI serve a API e o build do React na mesma porta.
# A receita é a do Cristopher: a NAS usa páginas de memória de 32K e a zlib e a
# bzip2 do Debian vêm alinhadas a 4K ("ELF load command ... not page-aligned"),
# por isso recompilam-se a 64K.
#
#   IMG=travel:v1 ./build-nas.sh /tmp/travel-nas-v1.tar

# --- 1) frontend: corre na arquitetura nativa (é só ficheiros estáticos) ---
FROM --platform=$BUILDPLATFORM node:20-alpine AS frontend
WORKDIR /front
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
# vazio = mesma origem: o frontend chama /api do servidor que o serviu
ENV VITE_API_URL=""
RUN npm run build

# --- 2) builder armv7: bibliotecas realinhadas + wheels ---
FROM python:3.12-slim AS builder
ENV ALIGN="-Wl,-z,max-page-size=0x10000"

# libffi: o cffi (do curl_cffi) não tem wheel armv7 e compila-se.
RUN apt-get update && apt-get install -y --no-install-recommends \
        build-essential curl ca-certificates libffi-dev libssl-dev pkg-config \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src

RUN curl -fsSL https://zlib.net/fossils/zlib-1.3.1.tar.gz -o zlib.tar.gz \
    && tar xzf zlib.tar.gz && cd zlib-1.3.1 \
    && CFLAGS="-O2 -fPIC $ALIGN" LDFLAGS="$ALIGN" ./configure --prefix=/patched \
    && make -j"$(nproc)" && make install

# o Makefile da bzip2 não usa LDFLAGS, daí o flag ir no CFLAGS
RUN curl -fsSL https://sourceware.org/pub/bzip2/bzip2-1.0.8.tar.gz -o bzip2.tar.gz \
    && tar xzf bzip2.tar.gz && cd bzip2-1.0.8 \
    && make -f Makefile-libbz2_so CFLAGS="-O2 -fPIC -D_FILE_OFFSET_BITS=64 $ALIGN" \
    && mkdir -p /patched/lib && cp libbz2.so.1.0.8 /patched/lib/

# uvicorn sem [standard]: o uvloop e o httptools não têm wheel armv7.
# O playwright fica de fora: não há Chromium para ARM de 32 bits. O "Incluir
# mais companhias" (Google Flights) funciona na mesma, por HTTP com o curl_cffi.
# bcrypt 3.2.2 em vez do 4: o 4 é Rust e não tem wheel armv7; o 3 compila em C
# e os hashes são os mesmos ($2b$), as passwords do Mac continuam a servir.
COPY backend/requirements.txt .
RUN sed -e 's/uvicorn\[standard\]/uvicorn/' -e '/^playwright/d' -e 's/^bcrypt==.*/bcrypt==3.2.2/' requirements.txt > req-nas.txt \
    && pip wheel --no-cache-dir -r req-nas.txt -w /wheels

# --- 3) runtime armv7: sem compilador, com as bibliotecas corrigidas ---
FROM python:3.12-slim AS runtime
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends tzdata \
    && rm -rf /var/lib/apt/lists/*

# sem isto o contentor corre em UTC e os trabalhos diários saem à hora errada
ENV TZ=Europe/Lisbon
RUN ln -snf /usr/share/zoneinfo/$TZ /etc/localtime && echo $TZ > /etc/timezone

COPY --from=builder /patched/lib/libz.so.1.3.1 /usr/lib/arm-linux-gnueabihf/libz.so.1.3.1
COPY --from=builder /patched/lib/libbz2.so.1.0.8 /usr/lib/arm-linux-gnueabihf/libbz2.so.1.0.4

COPY --from=builder /wheels /wheels
COPY --from=builder /src/req-nas.txt ./
RUN pip install --no-cache-dir --no-index --find-links=/wheels -r req-nas.txt \
    && rm -rf /wheels req-nas.txt

COPY backend/*.py ./
COPY backend/routers ./routers
COPY backend/data/place_names.json ./data/place_names.json
COPY --from=frontend /front/dist ./static

# Estado todo no volume /data: a base e as cópias diárias.
# Sem modelo local (o Ollama não existe para ARM de 32 bits).
ENV PRODUCTION=1 \
    ALLOW_REGISTER=0 \
    LOCAL_AI=0 \
    DATABASE_URL=sqlite:////data/travel.db \
    BACKUP_DIR=/data/backups \
    STATIC_DIR=/app/static
RUN mkdir -p /data

EXPOSE 8002
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8002", "--proxy-headers", "--forwarded-allow-ips", "*"]
