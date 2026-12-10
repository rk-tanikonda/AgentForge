.PHONY: init build dev test migrate
init:
	@if test -e .env; then printf '%s\n' '.env already exists'; else \
		umask 077; \
		{ printf 'AGENTFORGE_DB_PASSWORD=%s\n' "$$(openssl rand -hex 24)"; \
		  printf 'AGENTFORGE_SECRET_KEY=%s\n' "$$(openssl rand -hex 32)"; } > .env; \
	fi

build:
	npm --prefix web ci
	npm --prefix web run build -- --webpack
	mkdir -p bin
	go build -o bin/agentforge ./cmd/agentforge
	go build -o bin/forgectl ./cmd/forgectl

dev: build
	./bin/agentforge

test:
	go test -race -coverpkg=./internal/... -coverprofile=coverage.out ./cmd/... ./internal/...
	go tool cover -func=coverage.out
	npm --prefix web test

migrate:
	go run ./cmd/agentforge migrate
