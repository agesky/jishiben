#!/bin/sh
set -e

# compose 挂载的 ./data 若由 Docker 以 root 创建，容器内的 app 用户会打不开
# SQLite 数据库。降权前先修正一次属主，首次部署无需手工 chown。
# 无权修改时（例如只读挂载）不阻断启动，由应用自行报错。
chown -R app:app /app/data 2>/dev/null || true

# 应用进程仍以非 root 的 app 用户运行
exec su-exec app "$@"
