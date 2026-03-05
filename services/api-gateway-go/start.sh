#!/usr/bin/env bash
# start.sh — 一键启动 QuantAgent API Gateway
# 用法: bash start.sh
# 无需任何外部依赖（Redis/MySQL/RocketMQ 全部默认关闭，使用内存模式）

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "========================================"
echo "  QuantAgent API Gateway"
echo "  Zero-dependency mode (in-memory cache)"
echo "========================================"
echo ""
echo "Default user: admin / admin"
echo "API base:     http://localhost:8080"
echo "Health:       http://localhost:8080/healthz"
echo ""
echo "To enable Redis:   REDIS_ENABLED=true REDIS_ADDR=127.0.0.1:6379 bash start.sh"
echo "To enable MySQL:   MYSQL_ENABLED=true MYSQL_DSN='...' bash start.sh"
echo ""

go run ./cmd/gateway/main.go
