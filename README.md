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
- **关键字搜索**：按标题或正文内容实时检索，支持中英文
- **默认标题**：新建便签自动以「年-月-日 时:分」作为标题，随时可手动修改；列表底部显示「更新于: 年-月-日 时:分」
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
4. **部署完成后第一件事**：进入 Cloudflare Dashboard → 你的 Worker → **Settings → Variables and Secrets**，把 `SECRET_KEY` 改成自己的随机长串（可用 `openssl rand -hex 32` 生成），保存后 Worker 会自动重启
5. 打开 `https://<你的worker名>.<账号子域>.workers.dev`，输入密钥即可使用

> 未完成第 4 步时，应用会主动拒绝访问并提示先设置密钥，不会以弱口令对外开放。数据库表结构在首次请求时自动创建，无需手动执行迁移。

### 提示「Cloudflare 目前无法创建 Git 仓库」

这条报错来自 Cloudflare 在你自己的 GitHub 账号下**新建仓库**这一步（按钮会把模板克隆成一份新仓库），与项目代码和 Wrangler 配置无关。按顺序排查：

1. **换一个仓库名**（最常见）。配置页里的仓库名默认与源仓库相同；如果你选中的 GitHub 账号下已经有同名仓库，GitHub 会拒绝创建。常见于两种情况：你本人就是源仓库的所有者（`agesky/jishiben` 已存在），或之前点过一次按钮留下了残留仓库。把新仓库名改成账号下不存在的名字，例如 `jishiben-app`，再试一次。
   > 不要删除源仓库 `agesky/jishiben`，它是模板本身；要清理的是你自己账号下自动生成的那份副本。
2. **重新授权 Cloudflare 的 GitHub App**。打开 <https://github.com/settings/installations>，找到 **Cloudflare Workers and Pages** → **Configure** 检查权限与仓库访问范围；必要时先 **Uninstall**，再回到 Cloudflare 重新授权一次（Cloudflare 曾为这个 App 增加过权限，旧授权不刷新会持续失败）。组织仓库还需在组织设置 → **Third-party access → GitHub Apps** 里刷新授权范围；启用了 SAML SSO 的账号要给这个 App 授权 SSO。
3. **重试或稍后再试**。这是 Cloudflare 的通用兜底提示，也可能是平台侧临时故障：换个浏览器或无痕窗口、清理 Cloudflare 相关 cookie 后重试，过几小时再点，并可查看 <https://www.cloudflarestatus.com/>。

**仍失败就绕开按钮**，也就是错误提示里说的「手动创建仓库并从现有仓库部署」：

1. 在 GitHub 上 Fork 本仓库（或新建空仓库后把代码 push 进去）
2. Cloudflare Dashboard → **Workers & Pages → Create → 连接 GitHub / 导入仓库**，选中它
3. 构建命令填 `npm run build`，部署命令填 `npx wrangler deploy`
4. 手动导入不会自动创建 D1 和 R2，需要自己建好并把 `database_id` 填进 `wrangler.jsonc`：

   ```bash
   npx wrangler d1 create jishiben-db          # 记下输出的 database_id
   npx wrangler r2 bucket create jishiben-files
   ```

5. 部署后在 Worker 的 **Settings → Variables and Secrets** 里设置 `SECRET_KEY`

也可以完全不用 Git 集成：本机执行下文的「手动部署 Workers 版」，或配置[仓库自带的 GitHub Actions 自动部署](#自动部署cicd)。

### 关于 `SECRET_KEY` 的变量类型

一键部署默认把 `SECRET_KEY` 创建为**密钥（Secret，加密）**类型，这是推荐做法。如果你在 Dashboard 里手动把它改成**文本（Text，明文）**类型，应用同样能接受并正常运行——两种类型在 Worker 里都按字符串读取。

> 建议保持「密钥」类型，值不会在 Dashboard 和 Wrangler 中以明文显示。

### Cloudflare 版变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `SECRET_KEY` | 示例占位值（**必须修改**） | 访问密钥，在 Dashboard 的 Variables and Secrets 里设置，密钥 / 文本类型均可 |
| `MAX_FILE_SIZE` | `20` | 单个上传文件大小上限，**单位 M（MB）**；例如填 `50` 表示 50MB。改 `wrangler.jsonc` 里的 `vars` 后重新部署生效 |

**手动部署 Workers 版**（不想用按钮时）：

```bash
git clone https://github.com/agesky/jishiben.git && cd jishiben
npx wrangler d1 create jishiben-db          # 记下输出的 database_id
npx wrangler r2 bucket create jishiben-files
# 把 database_id 填进 wrangler.jsonc
npx wrangler secret put SECRET_KEY          # 按提示输入自己的密钥
npm run deploy:cf
```

> `npm run deploy:cf` 带有 `--keep-vars`，会保留你在 Dashboard 里设置的密钥，不会把它重置。密钥不写进配置文件，公开仓库也安全。

**免费额度**：Cloudflare 免费方案包含 D1 与 R2 的日常用量，个人使用通常足够。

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
| `MAX_FILE_SIZE` | `20` | 单个上传文件大小上限，**单位 M（MB）** |
| `IMAGE` | `ghcr.io/agesky/jishiben:latest` | 镜像地址，一般不用改 |

没设置 `SECRET_KEY` 时启动会直接报错退出，这是刻意设计，避免带弱口令上线。镜像由仓库自带的 GitHub Actions 自动构建（支持 amd64 / arm64），无需本地构建。

> 两种部署方式的 `MAX_FILE_SIZE` 单位一致，都是 **M（MB）**。

---

## 自动部署（CI/CD）

仓库自带两条 GitHub Actions 工作流，`push` 到 `main` 会自动执行：

| 工作流 | 作用 | 是否需要额外配置 |
|--------|------|------------------|
| `docker-publish.yml` | 构建 Docker 镜像并推送到 GHCR（amd64 / arm64），打 `v1.0.0` 标签还会生成版本号镜像 | 仅需开启 Workflow permissions 的 **Read and write** |
| `cloudflare-deploy.yml` | 构建前端并 `wrangler deploy` 到你自己的 Cloudflare 账号 | 需配置下面 3 个仓库 Secrets |

### 开启 Cloudflare 自动部署

在仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

| Secret | 获取方式 |
|--------|----------|
| `CLOUDFLARE_API_TOKEN` | Cloudflare Dashboard → My Profile → API Tokens → Create Token，选 **Edit Cloudflare Workers** 模板，Account Resources 限定自己的账号 |
| `CLOUDFLARE_ACCOUNT_ID` | Dashboard 右侧栏的 Account ID，或执行 `npx wrangler whoami` |
| `CLOUDFLARE_D1_DATABASE_ID` | Dashboard → D1 → `jishiben-db` 的 Database ID；也可执行 `npx wrangler d1 list`。一键部署生成的那个克隆仓库里，`wrangler.jsonc` 已被回填了真实 ID，可直接复制 |

配置完成后，每次 `git push` 都会自动重新部署 Worker；也可以在 Actions 页面手动 **Run workflow**。**未配置这三项时工作流会安全跳过**（显示成功并给出提示），不会报错，fork 出去的仓库默认不会误部署。

两个细节：

- 部署命令带 `--keep-vars`，你在 Cloudflare Dashboard 里设置的 `SECRET_KEY`（密钥或文本类型）**不会被自动部署覆盖或重置**，密钥也无需交给 GitHub。
- 仓库里的 `wrangler.jsonc` 使用全零占位的 `database_id`（一键部署按钮要求如此），自动部署时会用上面的 Secret 替换成真实 ID，不会改动仓库文件。

> 若你的 Worker 名称不是 `jishiben`，请同步修改 `wrangler.jsonc` 里的 `name`，否则会部署成一个新 Worker。

---

## 日常使用

**升级版本**

```bash
# Docker 版
docker compose pull && docker compose up -d

# Workers 版：git push 后自动部署；或在按钮生成的仓库里 push，Workers Builds 自动重新构建
```

**数据备份**

Docker 版的所有便签和上传文件都在 `DATA_DIR` 指向的目录里，打包即可：

```bash
tar -czf jishiben-backup-$(date +%F).tar.gz data/
```

恢复时把 `data/` 放回原目录再启动即可，升级、重建容器都不会丢数据。Workers 版可用 `npx wrangler d1 export jishiben-db --remote --output backup.sql` 导出便签数据。

**绑定域名 + HTTPS**（可选）

Docker 版用 nginx 反代到 3001 端口并签发证书，参考仓库里的 `nginx.conf.example`（注意 `client_max_body_size` 要大于上传上限，示例给 25m）：

```bash
sudo certbot --nginx -d your-domain.com
```

Workers 版直接在 Dashboard 的 **Settings → Domains & Routes** 添加自定义域名，证书由 Cloudflare 自动签发。

---

## 常见问题

**一键部署时提示「无法创建 Git 仓库」怎么办？**
先换一个配置页里的仓库名（不要与账号下已有仓库重名），再重新授权 Cloudflare 的 GitHub App。完整步骤和「从现有仓库导入」的替代做法，见上文「方式一」里的《提示「Cloudflare 目前无法创建 Git 仓库」》小节。

**忘记密钥怎么办？**
密钥无法找回（设计如此）。Docker 版编辑 `.env` 换一个新密钥再 `docker compose up -d`；Workers 版在 Dashboard 的 Variables and Secrets 里改。数据都不受影响。

**`SECRET_KEY` 该用「密钥」还是「文本」类型？**
推荐「密钥（Secret）」，值会被加密隐藏。手动改成「文本（Text）」也能正常运行，只是值在 Dashboard 里可见。自动部署对两种类型都不会覆盖。

**可以多人一起用吗？**
目前是单密钥设计，知道密钥的人共用同一份数据，适合个人或互相信任的小圈子。各自部署一套实例即可实现隔离，密钥、端口、数据都互不相干。

**数据存在哪里？**
Docker 版全部在自己的服务器：便签在 SQLite，图片/附件是普通文件，都在 `data/`。Workers 版在自己的 Cloudflare 账号：便签在 D1，文件在 R2，不会经过项目作者。

**两种部署的数据能互通吗？**
不能直接互通，两者是独立的存储。如需迁移，用 API 导出便签再导入即可。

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
| `npm run deploy:cf` | 手动部署 Workers 版（带 `--keep-vars`，保留 Dashboard 密钥） |

本地调试 Workers 版前，先创建密钥文件（该文件已被 `.gitignore` 排除，不会提交）：

```bash
echo "SECRET_KEY=你的测试密钥" > .dev.vars
```

目录结构：`web/` 前端，`server/` Node 版后端，`worker/` Workers 版后端，`wrangler.jsonc` 为 Workers 配置，`.github/workflows/` 为两条自动部署工作流。

想基于它做自己的版本？Fork 之后即可复用仓库自带的工作流：

1. 在仓库设置中开启 **Settings → Actions → General → Workflow permissions → Read and write**
2. push 到 `main` 自动构建并推送 `ghcr.io/你的用户名/仓库名:latest`（镜像名自动取仓库名，无需改配置）；push `v1.0.0` 形式的标签会额外生成版本号镜像
3. 想同时自动部署到自己的 Cloudflare，按上文「自动部署」配置 3 个 Secrets 即可
4. 若仓库为私有，GHCR 镜像默认私有，服务器拉取前需用 PAT（`read:packages` 权限）执行 `docker login ghcr.io`

一键部署按钮同样适用于 fork 出来的公开仓库，把 README 里的按钮链接换成自己的仓库地址即可。

---

## API

两种后端实现完全相同的 REST API，所有接口（除文件读取）要求 `Authorization: Bearer <SECRET_KEY>`：

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/notes` | 便签列表（含摘要）；可用 `?q=关键字` 按标题 + 全文检索 |
| GET | `/api/notes/:id` | 单条便签正文 |
| POST | `/api/notes` | 新建便签 |
| PUT | `/api/notes/:id` | 更新（带 version 乐观锁，可 `force: true` 覆盖） |
| DELETE | `/api/notes/:id` | 删除便签及关联文件 |
| POST | `/api/files` | 上传文件（multipart，字段 `file`） |
| GET | `/api/files/:id?token=` | 读取文件 |
| DELETE | `/api/files/:id` | 删除文件 |
| GET | `/api/health` | 校验密钥 |

欢迎提 Issue 和 PR。
