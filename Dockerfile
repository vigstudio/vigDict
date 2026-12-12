FROM debian:bookworm-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl pkg-config \
    && rm -rf /var/lib/apt/lists/*
ENV RUSTUP_HOME=/usr/local/rustup \
    CARGO_HOME=/usr/local/cargo \
    PATH=/usr/local/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --default-toolchain 1.99.0 --profile minimal
WORKDIR /build
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY src ./src
COPY public ./public
RUN cargo build --release --locked

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl libsndfile1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv
RUN uv venv /opt/vigdict-venv --python /usr/local/bin/python3 \
    && uv pip install --python /opt/vigdict-venv/bin/python \
       "edge-tts>=7,<8" "soundfile>=0.12,<1" "numpy>=2,<3" \
       "psycopg[binary]>=3.2,<4" "python-dotenv>=1,<2" "pypdf>=5,<6"
WORKDIR /app
COPY --from=builder /build/target/release/vigdict /app/vigdict
COPY public ./public
COPY scripts ./scripts
COPY tests ./tests
RUN mkdir -p /app/public/media /app/storage/tts /app/storage/logs /app/data
EXPOSE 8471
CMD ["/app/vigdict", "serve", "--host", "0.0.0.0", "--port", "8471"]
