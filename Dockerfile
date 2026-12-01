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

# 以非 root 用户运行；数据目录交给挂载卷，这里只确保存在且可写
RUN addgroup -S app && adduser -S -G app app && mkdir -p /app/data && chown -R app:app /app
USER app

EXPOSE 3001
CMD ["node", "server/dist/index.js"]
