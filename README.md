# 云便签 · 私密云端记事本

打开网页就能写，内容自动保存，换台设备打开接着写——一个部署在自己服务器上的云端便签，不依赖任何第三方服务，数据完全由自己掌控。

## 功能特性

- **随写随存**：停止输入后自动保存，顶部实时显示同步状态
- **多设备同步**：手机、电脑打开同一网址即可使用；另一台设备的改动会自动合并，不会互相覆盖
- **多条便签**：新建、切换、删除，列表带摘要预览
- **Markdown**：编辑 / 预览一键切换
- **图片与附件**：截图直接粘贴、文件拖入即上传
- **私密访问**：单密钥解锁，只有知道密钥的人能用

技术栈：React + TypeScript 前端，Node.js + Express 后端，SQLite 存储，Docker 分发。

## 快速开始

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

## 配置说明

所有配置都在 `.env` 文件里，按需修改：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `SECRET_KEY` | 无（**必填**） | 访问密钥，忘了只能改文件重启 |
| `PORT` | `3001` | 对外端口 |
| `DATA_DIR` | `./data` | 数据目录（数据库 + 上传文件） |
| `MAX_FILE_SIZE` | `20971520`（20MB） | 单个上传文件大小上限（字节） |
| `IMAGE` | `ghcr.io/agesky/jishiben:latest` | 镜像地址，一般不用改 |

没设置 `SECRET_KEY` 时启动会直接报错退出，这是刻意设计，避免带弱口令上线。

## 日常使用

**升级版本**

```bash
docker compose pull && docker compose up -d
```

**数据备份与恢复**

所有笔记和上传的文件都在 `DATA_DIR` 指向的目录里：

```bash
tar -czf jishiben-backup-$(date +%F).tar.gz data/
```

恢复时把 `data/` 放回原目录再启动即可。升级、重建容器都不会丢数据。

**绑定域名 + HTTPS**（可选）

用 nginx 反代到 3001 端口并签发证书，参考仓库里的 `nginx.conf.example`。注意 `client_max_body_size` 要大于上传大小上限（默认 20MB，示例给 25m）。

```bash
sudo certbot --nginx -d your-domain.com
```

## 常见问题

**忘记密钥怎么办？**
密钥无法找回（设计如此）。编辑服务器上的 `.env` 换一个新密钥，然后 `docker compose up -d`，所有数据不受影响。

**可以多人一起用吗？**
目前是单密钥设计，知道密钥的人共用同一份数据，适合个人或互相信任的小圈子。部署多套实例（不同端口、不同密钥、不同数据目录）也可以实现多人隔离使用。

**数据存在哪里？**
全部在你的服务器上：笔记在 SQLite 数据库，图片/附件是普通文件，都在 `data/` 目录。

## 从源码运行 / 二次开发

```bash
git clone https://github.com/agesky/jishiben.git
cd jishiben
cp .env.example .env      # 改 SECRET_KEY
npm run install:all       # 安装前后端依赖
npm run dev               # 前端 http://localhost:5173，后端 3001
```

想基于它做自己的版本？Fork 之后即可复用仓库自带的 GitHub Actions 工作流（`.github/workflows/docker-publish.yml`）：

1. 在仓库设置中开启 **Settings → Actions → General → Workflow permissions → Read and write**
2. push 到 `main` 自动构建并推送 `ghcr.io/你的用户名/仓库名:latest`（镜像名自动取仓库名，无需改配置）；push `v1.0.0` 形式的标签会额外生成版本号镜像
3. 若仓库为私有，GHCR 镜像默认私有，服务器拉取前需用 PAT（`read:packages` 权限）执行 `docker login ghcr.io`

构建细节见 `Dockerfile`（多阶段构建，支持 amd64 / arm64）。

## API

应用前后端通过 REST API 交互，所有接口（除文件读取）要求 `Authorization: Bearer <SECRET_KEY>`：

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
