# ---------- 构建阶段 ----------
FROM node:22-alpine AS builder
WORKDIR /app
# 由 GitHub Actions 注入 commit SHA，写进构建产物 /version.json；本机 build 时留空
ARG APP_COMMIT=""
ENV APP_COMMIT=$APP_COMMIT
# better-sqlite3 需要本地编译
RUN apk add --no-cache python3 make g++

# 先只拷贝依赖清单，利用 Docker 层缓存
# 根 package.json 是版本号来源，Vite 构建时会读取它
COPY package.json ./
COPY server/package.json server/package-lock.json ./server/
COPY web/package.json web/package-lock.json ./web/
RUN cd server && npm ci --no-audit --no-fund
RUN cd web && npm ci --no-audit --no-fund

# 再拷贝源码并构建
COPY server ./server
COPY web ./web
RUN cd server && npm run build
RUN cd web && npm run build

# ---------- 运行阶段 ----------
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# 入口脚本先修正挂载卷属主，再降权到 app 用户运行应用（进程本身始终非 root）
RUN apk add --no-cache su-exec \
    && addgroup -S app && adduser -S -G app app \
    && mkdir -p /app/data && chown -R app:app /app \
    && sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
    && chmod +x /usr/local/bin/docker-entrypoint.sh
USER root

EXPOSE 3001
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server/dist/index.js"]
