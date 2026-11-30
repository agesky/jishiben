# 云纸张 · 私密云端记事本

一个自己掌控的云端记录工具：打开网页就能写，内容自动保存到云端，换设备打开继续写。支持多条笔记、Markdown 排版、图片/附件，全部数据存在你自己的服务器上。

功能：

- 随写随存，防抖自动同步，顶部实时显示同步状态
- 多条笔记管理：新建、切换、删除、列表预览
- Markdown 编辑 + 预览，排版友好
- 图片直接粘贴 / 拖入即上传，附件一键上传
- 多设备同步：列表定时刷新；若同一条被别的设备改动，自动合并最新版本
- 单密钥私密访问，数据只归你一人

## 技术栈

- 前端：React 19 + TypeScript + Vite + marked
- 后端：Node.js + Express + TypeScript
- 存储：SQLite（笔记元数据）+ 本地文件（上传的图片/附件）
- 构建：GitHub Actions → GitHub Container Registry（GHCR）
- 部署：Docker + docker-compose，可选 nginx + HTTPS

---

## 一、整体流程（GitHub 构建镜像 → 服务器拉镜像部署）

```
你 push 代码/标签到 GitHub
        │
        ▼
GitHub Actions 自动构建 Docker 镜像（amd64 + arm64）
        │
        ▼
推送到 GHCR：ghcr.io/你的用户名/cloud-notes:latest
        │
        ▼
服务器 docker compose pull 拉镜像 → up -d 起容器
        │
        ▼
每个部署者用自己的 .env 设置 SECRET_KEY，互不干扰
```

## 二、首次配置 GitHub（一次性）

1. 把本目录作为仓库推到你的 GitHub（见文末「六、推到 GitHub」）。
2. 仓库设置里开启 Actions 读写权限：
   - 进入仓库 **Settings → Actions → General**
   - 找到 **Workflow permissions**，选择 **Read and write permissions**
   - 勾选 **Allow GitHub Actions to create and approve pull requests**（可选）
3. 如果仓库是**私有**的，GHCR 镜像默认也是私有，服务器拉取前需要登录（见第四步）。公开仓库可跳过登录。
4. 触发构建（满足任一即可）：
   - 往 `main` / `master` 分支 push 代码 → 生成 `latest` 标签镜像
   - push 一个 `v` 开头的标签，如 `git tag v1.0.0 && git push origin v1.0.0` → 生成 `1.0.0`、`v1.0.0`、`1.0.0`(major.minor) 标签
   - 在仓库 **Actions** 页面手动点 **Run workflow**
5. 构建完成后，在仓库页面右侧 **Packages** 里能看到 `cloud-notes` 镜像。

工作流文件在 `.github/workflows/docker-publish.yml`，镜像名会自动取 `仓库名/仓库名`，全小写，无需手改。

## 三、服务器部署（拉镜像方式）

```bash
# 1. 在服务器上建一个目录，只需要两个文件
mkdir cloud-notes && cd cloud-notes
#    把仓库里的 docker-compose.yml 和 deploy.env.example 拷进来

# 2. 准备自己的配置（每个部署者各自设置）
cp deploy.env.example .env
#   编辑 .env：
#     IMAGE      改成 ghcr.io/你的用户名/cloud-notes:latest（全小写）
#     SECRET_KEY 改成你自己的随机长串：openssl rand -hex 24
#     PORT       对外端口，默认 3001

# 3. 如果是私有仓库，先登录 GHCR（公开仓库跳过）
#    echo "<PAT>" | docker login ghcr.io -u <你的用户名> --password-stdin
#    PAT 在 GitHub: Settings → Developer settings → Personal access tokens → Tokens(classic)
#    需要 read:packages 权限

# 4. 拉取镜像并启动
docker compose pull
docker compose up -d

# 查看状态 / 日志
docker compose ps
docker compose logs -f
```

访问 `http://服务器IP:3001`，输入你设置的 SECRET_KEY 即可使用。

### 升级到新版本

```bash
docker compose pull      # 拉取最新镜像
docker compose up -d     # 用新镜像重建容器（数据不丢）
```

### 数据持久化

笔记和上传文件都在宿主机的 `./data/` 目录（SQLite 数据库 + 上传文件），通过 volumes 挂进容器。`docker compose down`、容器重建、镜像升级都不会丢数据。

> 注意：`SECRET_KEY` 是必填项。没在 `.env` 里设置时 `docker compose` 会直接报错退出，避免把弱口令/空密钥上线。

## 四、绑定域名 + HTTPS（可选）

用 nginx 反代到 3001 端口并配 Certbot 免费证书，参考 `nginx.conf.example`：

1. 把 `server_name` 和证书路径换成你的域名
2. `proxy_pass` 指向 `http://127.0.0.1:3001`
3. `client_max_body_size` ≥ 后端 `MAX_FILE_SIZE`（默认 20MB，示例给 25m）

```bash
sudo certbot --nginx -d your-domain.com
```

> 明文 HTTP 传输密钥有风险，公网使用强烈建议上 HTTPS。

## 五、本地开发（不构建镜像）

需要 Node.js 20+。

```bash
cp .env.example .env      # 改 SECRET_KEY
npm run install:all       # 安装前后端依赖
npm run dev               # 前端 5173 / 后端 3001
```

本地开发用 `.env`（在仓库根目录）；服务器部署用 `deploy.env.example` 生成的 `.env`（在服务器目录），两者用途不同。

## 六、推到 GitHub

```bash
git init
git remote add origin https://github.com/你的用户名/cloud-notes.git
git add .
git commit -m "初始提交：云纸张云端记事本"
git branch -M main
git push -u origin main
# 打版本标签触发带版本号的镜像构建
git tag v1.0.0 && git push origin v1.0.0
```

> 本仓库已初始化 Git 并完成首次提交，你只需加 remote 并 push 即可。

## 七、关于密钥

- `SECRET_KEY` 是唯一访问凭证，前端靠它解锁，后端靠它校验 API
- 忘了无法找回（设计使然），只能改服务器上的 `.env` 再 `docker compose up -d`
- 生成随机串：`openssl rand -hex 24`
- 多人各自部署时各自设置，互不影响

## 八、数据备份

```bash
tar -czf notes-backup-$(date +%F).tar.gz data/
```

把备份的 `data/` 放回服务器目录即可恢复。

## 九、API 一览

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 校验密钥 |
| GET | `/api/notes` | 笔记列表（含摘要） |
| GET | `/api/notes/:id` | 单条笔记正文 |
| POST | `/api/notes` | 新建笔记 |
| PUT | `/api/notes/:id` | 更新（带 version 乐观锁，可 `force: true` 覆盖） |
| DELETE | `/api/notes/:id` | 删除笔记及关联文件 |
| POST | `/api/files` | 上传文件（multipart，字段 `file`） |
| GET | `/api/files/:id?token=` | 读取文件（图片 URL 内嵌 token） |
| DELETE | `/api/files/:id` | 删除文件 |

所有 API（除文件读取用 query token 外）都要求 `Authorization: Bearer <SECRET_KEY>`。
