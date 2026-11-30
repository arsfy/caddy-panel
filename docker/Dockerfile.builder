# Isolated xcaddy builder image (receives build params only; mounts independent cache & artifacts volumes)
FROM golang:alpine AS builder-compile
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY internal ./internal
COPY cmd/builder ./cmd/builder
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/caddy-builder ./cmd/builder

FROM golang:alpine
RUN apk add --no-cache git ca-certificates tzdata
RUN go install github.com/caddyserver/xcaddy/cmd/xcaddy@latest

COPY --from=builder-compile /out/caddy-builder /usr/local/bin/caddy-builder
RUN mkdir -p /cache /artifacts

ENV BUILDER_CACHE_DIR=/cache \
    BUILDER_ARTIFACTS_DIR=/artifacts \
    BUILDER_LISTEN_ADDR=:18091

EXPOSE 18091
ENTRYPOINT ["/usr/local/bin/caddy-builder"]
