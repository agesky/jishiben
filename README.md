# 云便签 · 私密云端记事本

打开网页就能写，内容自动保存，换台设备打开接着写。单密钥私密访问，数据完全由自己掌控。

**[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/agesky/jishiben)**

两种部署方式，任选其一（API 与前端完全一致，功能没有差别）：

| 方式 | 适合 | 数据存放 |
|------|------|----------|
| **Cloudflare Workers**（点上方按钮） | 没有服务器、想零运维免费试用 | 自己 CF 账号下的 D1 数据库 + R2 存储 |
| **Docker 自托管** | 有自己的服务器 / NAS | 服务器本地 `data/` 目录 |

## 功能特性

- **随写随存**：停止输入后自动保存，顶部实时显示同步状态
- **多设备同步**：手机、电脑打开同一网址即可使用；另一台设备的改动会自动合并，不会互相覆盖
- **多条便签**：新建、切换、删除，列表带摘要预览
- **Markdown**：编辑 / 预览一键切换
- **图片与附件**：截图直接粘贴、文件拖入即上传
- **私密访问**：单密钥解锁，只有知道密钥的人能用

技术栈：React + TypeScript 前端（两种部署共用同一份）。Docker 版后端为 Node.js + Express + SQLite + 本地文件；Workers 版后端为 Hono + D1 + R2，前端静态资源由 Workers Static Assets 托管。

---

## 方式一：一键部署到 Cloudflare Workers

不需要服务器，也不需要装任何工具。

1. 点击页面顶部的 **Deploy to Cloudflare** 按钮，登录 Cloudflare 账号
2. 在配置页确认仓库名、Worker 名称，Cloudflare 会**自动创建**所需的 D1 数据库和 R2 存储桶并绑定好
3. 点击部署，等待 Workers Builds 完成构建（会自动安装前端依赖并生成静态资源）
4. **部署完成后第一件事**：进入 Cloudflare Dashboard → 你的 Worker → **Settings → Variables and Secrets**，把 `SECRET_KEY` 从默认值 `CHANGE_ME` 改成自己的随机长串（可用 `openssl rand -hex 32` 生成），保存后 Worker 会自动重启
5. 打开 `https://<你的worker名>.<账号子域>.workers.dev`，输入密钥即可使用

> 未完成第 4 步时，应用会主动拒绝访问并提示先设置密钥，不会以弱口令对外开放。数据库表结构在首次请求时自动创建，无需手动执行迁移。

**手动部署 Workers 版**（不想用按钮时）：

```bash
git clone https://github.com/agesky/jishiben.git && cd jishiben
npx wrangler d1 create jishiben-db          # 记下输出的 database_id
npx wrangler r2 bucket create jishiben-files
# 把 database_id 填进 wrangler.jsonc；同时把 vars.SECRET_KEY 改成自己的密钥
npm run deploy:cf
```

> 公开仓库请勿提交真实密钥；也可以部署后用 `npx wrangler secret put SECRET_KEY` 写入（此时需删掉 `wrangler.jsonc` 中同名的 `vars` 项）。

**免费额度**：Cloudflare 免费方案包含 D1 与 R2 的日常用量，个人使用通常足够；上传大小默认上限 20MB（可在变量 `MAX_FILE_SIZE` 调整，单位字节）。

---

## 方式二：Docker 自托管

前提：一台装了 Docker 的服务器（x86 或 ARM 均可）。

```bash
# 1. 准备目录和配置文件
mkdir jishiben && cd jishiben
curl -O https://raw.githubusercontent.com/agesky/jishiben/main/docker-compose.yml
curl -O https://raw.githubusercontent.com/agesky/jishiben/main/deploy.env.example
mv deploy.env.example .env

# 2. 编辑 .env，把 SECRET_KEY 改成你自己的随机长串
#    生成一个：openssl rand -hex 24

# 3. 启动
docker compose up -d
```

访问 `http://服务器IP:3001`，输入你设置的密钥即可使用。

> 公网使用建议配上 HTTPS，见下文「绑定域名」。

### Docker 版配置

所有配置都在 `.env` 文件里，按需修改：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `SECRET_KEY` | 无（**必填**） | 访问密钥，忘了只能改文件重启 |
| `PORT` | `3001` | 对外端口 |
| `DATA_DIR` | `./data` | 数据目录（数据库 + 上传文件） |
| `MAX_FILE_SIZE` | `20971520`（20MB） | 单个上传文件大小上限（字节） |
| `IMAGE` | `ghcr.io/agesky/jishiben:latest` | 镜像地址，一般不用改 |

没设置 `SECRET_KEY` 时启动会直接报错退出，这是刻意设计，避免带弱口令上线。镜像由仓库自带的 GitHub Actions 自动构建（支持 amd64 / arm64），无需本地构建。

---

## 日常使用

**升级版本**

```bash
# Docker 版
docker compose pull && docker compose up -d

# Workers 版：在用按钮部署时生成的那个仓库里 git push，Workers Builds 会自动重新构建；
# 或手动执行 npm run deploy:cf
```

**数据备份**

Docker 版的所有笔记和上传文件都在 `DATA_DIR` 指向的目录里，打包即可：

```bash
tar -czf jishiben-backup-$(date +%F).tar.gz data/
```

恢复时把 `data/` 放回原目录再启动即可，升级、重建容器都不会丢数据。Workers 版可用 `npx wrangler d1 export jishiben-db --remote --output backup.sql` 导出笔记数据。

**绑定域名 + HTTPS**（可选）

Docker 版用 nginx 反代到 3001 端口并签发证书，参考仓库里的 `nginx.conf.example`（注意 `client_max_body_size` 要大于上传上限，示例给 25m）：

```bash
sudo certbot --nginx -d your-domain.com
```

Workers 版直接在 Dashboard 的 **Settings → Domains & Routes** 添加自定义域名，证书由 Cloudflare 自动签发。

---

## 常见问题

**忘记密钥怎么办？**
密钥无法找回（设计如此）。Docker 版编辑 `.env` 换一个新密钥再 `docker compose up -d`；Workers 版在 Dashboard 的 Variables and Secrets 里改。数据都不受影响。

**可以多人一起用吗？**
目前是单密钥设计，知道密钥的人共用同一份数据，适合个人或互相信任的小圈子。各自部署一套实例即可实现隔离，密钥、端口、数据都互不相干。

**数据存在哪里？**
Docker 版全部在自己的服务器：笔记在 SQLite，图片/附件是普通文件，都在 `data/`。Workers 版在自己的 Cloudflare 账号：笔记在 D1，文件在 R2，不会经过项目作者。

**两种部署的数据能互通吗？**
不能直接互通，两者是独立的存储。如需迁移，用 API 导出笔记再导入即可。

---

## 从源码运行 / 二次开发

```bash
git clone https://github.com/agesky/jishiben.git
cd jishiben
cp .env.example .env      # 改 SECRET_KEY
npm run install:all       # 安装前后端依赖
npm run dev               # 前端 http://localhost:5173，后端 3001
```

常用脚本：

| 命令 | 作用 |
|------|------|
| `npm run dev` | 同时启动 Node 后端与前端开发服务器 |
| `npm run build:node` | 构建 Docker / Node 版（含前后端） |
| `npm run build` | 只构建前端静态资源，会自行安装 `web/` 依赖——Workers Builds 用的就是这条 |
| `npm run dev:cf` | 本地运行 Workers 版（需先在 `.dev.vars` 里设置 `SECRET_KEY`） |
| `npm run deploy:cf` | 手动部署 Workers 版 |

本地调试 Workers 版前，先创建密钥文件（该文件已被 `.gitignore` 排除，不会提交）：

```bash
echo "SECRET_KEY=你的测试密钥" > .dev.vars
```

目录结构：`web/` 前端，`server/` Node 版后端，`worker/` Workers 版后端，`wrangler.jsonc` 为 Workers 配置。

想基于它做自己的版本？Fork 之后即可复用仓库自带的 GitHub Actions 工作流（`.github/workflows/docker-publish.yml`）：

1. 在仓库设置中开启 **Settings → Actions → General → Workflow permissions → Read and write**
2. push 到 `main` 自动构建并推送 `ghcr.io/你的用户名/仓库名:latest`（镜像名自动取仓库名，无需改配置）；push `v1.0.0` 形式的标签会额外生成版本号镜像
3. 若仓库为私有，GHCR 镜像默认私有，服务器拉取前需用 PAT（`read:packages` 权限）执行 `docker login ghcr.io`

一键部署按钮同样适用于 fork 出来的公开仓库，把 README 里的按钮链接换成自己的仓库地址即可。

---

## API

两种后端实现完全相同的 REST API，所有接口（除文件读取）要求 `Authorization: Bearer <SECRET_KEY>`：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/notes` | 笔记列表（含摘要） |
| GET | `/api/notes/:id` | 单条笔记正文 |
| POST | `/api/notes` | 新建笔记 |
| PUT | `/api/notes/:id` | 更新（带 version 乐观锁，可 `force: true` 覆盖） |
| DELETE | `/api/notes/:id` | 删除笔记及关联文件 |
| POST | `/api/files` | 上传文件（multipart，字段 `file`） |
| GET | `/api/files/:id?token=` | 读取文件 |
| DELETE | `/api/files/:id` | 删除文件 |
| GET | `/api/health` | 校验密钥 |

欢迎提 Issue 和 PR。
