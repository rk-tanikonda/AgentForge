FROM node:24-bookworm-slim AS frontend
WORKDIR /source/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -- --webpack

FROM golang:1.26-bookworm AS backend
WORKDIR /source
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /agentforge ./cmd/agentforge && \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /forgectl ./cmd/forgectl

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && \
    rm -rf /var/lib/apt/lists/* && \
    mkdir -p /app/data && chown 10001:10001 /app/data
WORKDIR /app
COPY --from=backend /agentforge /usr/local/bin/agentforge
COPY --from=backend /forgectl /usr/local/bin/forgectl
COPY --from=frontend /source/web/out ./web/out
USER 10001:10001
ENV AGENTFORGE_ADDR=0.0.0.0:8080
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s CMD curl --fail --silent http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["/usr/local/bin/agentforge"]
