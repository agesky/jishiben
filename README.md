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
- **多设备同步**：手机、电脑打开同一网址即可使用；另一台设备的改动会自动同步，两边同时编辑同一条便签时会让你选择保留哪一份
- **多条便签**：新建、切换、删除，列表带摘要预览
- **关键字搜索**：按标题或正文内容实时检索，支持中英文
- **默认标题**：新建便签自动以「年-月-日 时:分」作为标题，随时可手动修改；列表底部显示「更新于: 年-月-日 时:分」
- **Markdown**：编辑 / 预览一键切换
- **图片与附件**：截图直接粘贴、文件拖入或点「上传附件」即上传；附件进入列表，可点「插入正文」加入便签，也能随时取消插入或删除
- **备份与迁移**：导出通用 JSON / Markdown 文件，可导入其他笔记 app，也能在两种部署之间搬数据；导出文件不含访问密钥
- **版本可见**：右上角显示版本号与构建 commit，随时核对线上跑的是不是最新代码
- **私密访问**：单密钥解锁；未设置或仍是示例占位值时会拒绝启动（Workers 版会锁定应用）

技术栈：React + TypeScript 前端（两种部署共用同一份）。Docker 版后端为 Node.js + Express + SQLite + 本地文件；Workers 版后端为 Hono + D1 + R2，前端静态资源由 Workers Static Assets 托管。

---

## 方式一：一键部署到 Cloudflare Workers

不需要服务器，也不需要装任何工具。

1. 点击页面顶部的 **Deploy to Cloudflare** 按钮，登录 Cloudflare 账号
2. 在配置页确认仓库名、Worker 名称，Cloudflare 会**自动创建**所需的 D1 数据库和 R2 存储桶并绑定好
3. 点击部署，等待 Workers Builds 完成构建（会自动安装前端依赖并生成静态资源）
4. **部署完成后第一件事**：进入 Cloudflare Dashboard → 你的 Worker → **Settings → Variables and Secrets**，把 `SECRET_KEY` 改成自己的密钥（长度不限，但**建议用 `openssl rand -hex 32` 生成随机长串**，不要用生日、单词等短口令；不能是示例占位值），保存后 Worker 会自动重启
5. （可选）若绑定了自己的自定义域名，可按下方「[Workers 版限流](#workers-版限流)」再加一条 WAF 规则加强边缘防护；默认 `workers.dev` 入口已有内置限流
6. 打开 `https://<你的worker名>.<账号子域>.workers.dev`，输入密钥即可使用

> 未完成第 4 步时，应用会主动拒绝访问并提示先设置密钥，不会以公开的示例口令对外开放；Workers 版内置限流随部署一起生效，无需额外配置。数据库表结构在首次请求时自动创建，无需手动执行迁移。

### 关于 `SECRET_KEY` 的变量类型

一键部署默认把 `SECRET_KEY` 创建为**密钥（Secret，加密）**类型，这是推荐做法。如果你在 Dashboard 里手动把它改成**文本（Text，明文）**类型，应用同样能接受并正常运行——两种类型在 Worker 里都按字符串读取。

> 建议保持「密钥」类型，值不会在 Dashboard 和 Wrangler 中以明文显示。

### Cloudflare 版变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `SECRET_KEY` | 示例占位值（**必须修改**） | 访问密钥，长度不限；在 Dashboard 的 Variables and Secrets 里设置，密钥 / 文本类型均可 |
| `MAX_FILE_SIZE` | `20` | 单个上传文件大小上限，**单位 M（MB）**；例如填 `50` 表示 50MB。改 `wrangler.jsonc` 里的 `vars` 后重新部署生效 |

### Workers 版限流

Workers 版在 `/api/*` 入口内置代码级限流，随 `wrangler.jsonc` 一起部署，不用在 Dashboard 配置。项目是单密钥设计，所以实例级额度是这一套部署共用的总量，不是每位用户各自的额度。

| 限流 | 计数依据 | 默认阈值（每 60 秒） | binding |
|------|----------|----------------------|---------|
| 比对密钥前的 IP 预限流 | 来源 IP 的 SHA-256 摘要 | 300 次 | `PREAUTH_IP_LIMITER` |
| 已认证的一般 API | 部署密钥的 SHA-256 摘要 | 600 次 | `API_LIMITER` |
| `POST /api/import` | 同上，另计 | 10 次 | `IMPORT_LIMITER` |
| `POST /api/files` | 同上，另计 | 60 次 | `UPLOAD_LIMITER` |

- 预限流发生在密钥校验之前，合法与非法请求都计数：同一 IP 超限时，即使带正确密钥也会暂时收到 429。同一 NAT 或移动网络下的多台设备会共用这个额度。
- 默认值按「5 台设备 × 每 60 秒 4 次轮询 + 图片请求 + 自动保存」估算并留了余量，是防滥用阈值而非严格配额；请按实际 429 日志调整 `wrangler.jsonc` 里 `ratelimits` 的 `simple.limit`（`period` 只能是 10 或 60）。
- 四个 `namespace_id`（`8101`–`8104`）是配置里自行选定的正整数字符串，只需保证在自己 Cloudflare 账号内不与其他 Worker 重复，**不需要在 Dashboard 创建**；重复时相同 key 会共用计数，尤其 IP 预限流可能造成跨项目误限流，必要时整组替换。
- 计数是近似的、按 Cloudflare 地点分别维护，超限返回统一 429 JSON，不伪造 `Retry-After`。限流依赖故障时，正确凭据会放行并记一条不含敏感值的日志，错误凭据返回 503，保证已解锁的设备仍能打开便签。
- 首次请求触发的限流检查在密钥比对之前，被拦截的请求不会进入建表、数据库初始化或请求体解析。

**验证**：连续快速请求 `/api/health`（带错误密钥）超过 IP 预限流阈值（默认 60 秒 300 次）后应返回 429，此时换正确密钥同样返回 429；等一个周期后恢复。导入与上传既受一般额度约束，也受各自专属额度约束。

**可选的 WAF 规则**（仅自定义域名 / Worker route）：WAF 只作用于经过 Cloudflare zone 的流量，对默认 `*.workers.dev` 地址不生效。若已绑定自定义域名并想再加一层边缘防护，可在 **Security → WAF → Rate limiting rules** 配规则，例如 URI Path `contains` `/api/`、按 IP 计数、10 秒内 50 次、Block。Free 计划只有 1 条规则，表达式只能用 Path 与 Verified Bot，不能按 Request method 匹配，计数周期与封禁时长都只能是 10 秒。若决定只通过自定义域名访问，在 `wrangler.jsonc` 设 `"workers_dev": false`，避免绕过 WAF 直接访问 `workers.dev`。WAF 规则属于账号 / 域名级设置，需在 Dashboard 手动配置一次，重新部署与 `--keep-vars` 都不会改动它。

> 据 2026-12 的官方定价与限制页，限流 binding 没有套餐门槛与单独计费项，Free 计划可用（官方文档未明文写出，配置时以自己账号显示为准）。本节只覆盖 Workers 版，Docker 版使用自己的内置限流。

**手动部署 Workers 版**（不想用按钮时）：

```bash
git clone https://github.com/agesky/jishiben.git && cd jishiben
npx wrangler secret put SECRET_KEY          # 按提示输入自己的密钥
npm run deploy:cf
```

> 首次部署时 Wrangler 会自动在你账号下创建 `jishiben-db`（D1）和 `jishiben-files`（R2）并完成绑定，不用手动建库或填 ID。`npm run deploy:cf` 带有 `--keep-vars`，会保留你在 Dashboard 里设置的密钥，不会把它重置；密钥不写进配置文件，公开仓库也安全。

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

# 2. 编辑 .env，把 SECRET_KEY 改成你自己的密钥（建议用 openssl rand -hex 32 生成随机长串）

# 3. 启动
docker compose up -d
```

默认只在本机回环地址开放 3001 端口，配合宿主机 nginx 反代提供 HTTPS，避免外网绕过 nginx 直连明文 HTTP。想直接用 `http://服务器IP:3001` 访问（不配反代），在 `.env` 里加一行 `BIND_ADDRESS=0.0.0.0`。

> 公网使用建议配上 HTTPS，见下文「绑定域名」。若走 nginx 反代，另在 `.env` 里按 Docker 网关网段设置 `TRUST_PROXY`（如 `172.16.0.0/12`），这样限流会按真实客户端 IP 计数，不会让所有请求共用一个配额。

### Docker 版配置

所有配置都在 `.env` 文件里，按需修改：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `SECRET_KEY` | 无（**必填**） | 访问密钥，不能是示例占位值，长度不限；忘了只能改文件重启 |
| `PORT` | `3001` | 对外端口 |
| `BIND_ADDRESS` | `127.0.0.1` | 端口绑定地址；没有 nginx、需要直接对外访问时改成 `0.0.0.0` |
| `TRUST_PROXY` | `loopback` | 走 nginx 反代时按 Docker 网关网段设置（如 `172.16.0.0/12`），让限流按真实 IP 计数 |
| `DATA_DIR` | `./data` | 数据目录（数据库 + 上传文件） |
| `MAX_FILE_SIZE` | `20` | 单个上传文件大小上限，**单位 M（MB）** |
| `IMAGE` | `ghcr.io/agesky/jishiben:latest` | 镜像地址，一般不用改 |

密钥为空或仍是示例占位值时，启动会直接报错退出，这是刻意设计，避免照抄示例配置以公开口令上线。容器入口会自动修正挂载数据目录的属主，最终以非 root 用户运行，首次部署无需手工 `chown`。镜像由仓库自带的 GitHub Actions 自动构建（支持 amd64 / arm64），无需本地构建。

> 两种部署方式的 `MAX_FILE_SIZE` 单位一致，都是 **M（MB）**。

---

## 自动部署（CI/CD）

用一键部署按钮或在 Cloudflare 导入仓库后，Workers Builds 会在每次 push 时自动构建部署，**不需要配置任何 Secret**。下面是两条可选的 GitHub Actions 工作流，`push` 到 `main` 会执行：

| 工作流 | 作用 | 是否需要额外配置 |
|--------|------|------------------|
| `docker-publish.yml` | 构建 Docker 镜像并推送到 GHCR（amd64 / arm64），打 `v1.0.0` 标签还会生成版本号镜像 | 仅需开启 Workflow permissions 的 **Read and write** |
| `cloudflare-deploy.yml` | 构建前端并 `wrangler deploy` 到你自己的 Cloudflare 账号 | 需配置下面 2 个仓库 Secrets |

### 开启 Cloudflare 自动部署

在仓库 **Settings → Secrets and variables → Actions → New repository secret** 添加：

| Secret | 获取方式 |
|--------|----------|
| `CLOUDFLARE_API_TOKEN` | Cloudflare Dashboard → My Profile → API Tokens → Create Token，选 **Edit Cloudflare Workers** 模板并追加 **D1:Edit** 权限（首次部署要自动创建 D1），Account Resources 限定自己的账号 |
| `CLOUDFLARE_ACCOUNT_ID` | Dashboard 右侧栏的 Account ID，或执行 `npx wrangler whoami` |

配置完成后，每次 `git push` 都会自动重新部署 Worker；也可以在 Actions 页面手动 **Run workflow**。**未配置这两项时工作流会安全跳过**（显示成功并给出提示），不会报错，fork 出去的仓库默认不会误部署。

两个细节：

- 部署命令带 `--keep-vars`，你在 Cloudflare Dashboard 里设置的 `SECRET_KEY`（密钥或文本类型）**不会被自动部署覆盖或重置**，密钥也无需交给 GitHub。
- 仓库里的 `wrangler.jsonc` 不写死 `database_id`：首次部署由 Wrangler 自动创建 D1 并按名称绑定，仓库里不需要存放任何账号相关的 ID。

> 若你的 Worker 名称不是 `jishiben`，请同步修改 `wrangler.jsonc` 里的 `name`，否则会部署成一个新 Worker。

---

## 日常使用

**查看当前版本**

顶部应用名旁边显示 `v<版本号> · <commit 短 SHA>`，点击可复制完整构建信息。也可以不打开页面直接查询：

```bash
curl https://你的域名/version.json
```

返回 `version`（版本号，取自仓库根目录 `package.json`）、`commit`（构建时的 Git commit 短 SHA）、`buildTime`（UTC 构建时间）。把 `commit` 与 GitHub 仓库的最新提交对比，就能确认线上部署是否为最新代码；发新版本时改根目录 `package.json` 的 `version` 并打 `vX.Y.Z` 形式的标签即可。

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

应用内也自带导出：右上角「**数据**」→「导出 JSON」或「导出 Markdown」，下载的文件可在另一套部署里用「导入备份…」还原。两种部署之间迁移数据就走这条路，格式说明见下文常见问题。

导出的文件不含访问密钥：正文里的附件链接会被剥离访问令牌；勾选「包含图片与附件」时成功读取的附件会内嵌成 data URI，个别读取失败的会保留一个不含令牌的相对链接并在界面提示。

**绑定域名 + HTTPS**（可选）

Docker 版用 nginx 反代到 3001 端口并签发证书，参考仓库里的 `nginx.conf.example`（`client_max_body_size` 需大于 50MB 的导入请求体上限，示例给 60m）：

```bash
sudo certbot --nginx -d your-domain.com
```

Workers 版直接在 Dashboard 的 **Settings → Domains & Routes** 添加自定义域名，证书由 Cloudflare 自动签发。

---

## 常见问题

**忘记密钥怎么办？**
密钥无法找回（设计如此）。Docker 版编辑 `.env` 换一个新密钥再 `docker compose up -d`；Workers 版在 Dashboard 的 Variables and Secrets 里改。数据都不受影响。

**旧便签里的附件链接还带主密钥吗？**
新上传的附件已改用按文件派生的只读令牌，链接里不再有主密钥。升级前就存在的旧链接仍是老格式，服务端为兼容历史数据仍会接受；介意的话可轮换 `SECRET_KEY` 止血——但轮换后旧链接会全部失效，相关图片需要重新上传。

**`SECRET_KEY` 该用「密钥」还是「文本」类型？**
推荐「密钥（Secret）」，值会被加密隐藏。手动改成「文本（Text）」也能正常运行，只是值在 Dashboard 里可见。自动部署对两种类型都不会覆盖。

**可以多人一起用吗？**
目前是单密钥设计，知道密钥的人共用同一份数据，适合个人或互相信任的小圈子。各自部署一套实例即可实现隔离，密钥、端口、数据都互不相干。

**数据存在哪里？**
Docker 版全部在自己的服务器：便签在 SQLite，图片/附件是普通文件，都在 `data/`。Workers 版在自己的 Cloudflare 账号：便签在 D1，文件在 R2，不会经过项目作者。

**两台设备同时改同一条便签会怎样？**
不会静默覆盖。保存时后端会核对版本号，发现另一台设备已更新就返回冲突，页面顶部出现提示条，让你选择「保留我的修改」或「使用云端版本」；切走时未保存的内容也会暂存，下次打开这条便签继续选择。

**能防止有人暴力猜测密钥吗？**
Docker 版内置了每 IP 每分钟的请求限流与更严的失败请求限流，Workers 版在 `/api/*` 入口内置分层限流（见上文「[Workers 版限流](#workers-版限流)」）。两者都是按 IP / 按地点的近似防护，挡不住换 IP 或分布式猜测，密钥强度才是根本防线：短口令（生日、常见单词、纯数字）仍可能被猜出，请务必用 `openssl rand -hex 32` 之类的随机长串。

**两种部署的数据能互通吗？**
不能直接互通，两者是各自独立的存储。迁移步骤：

1. 在旧实例右上角点「数据」→「导出 JSON」（或「导出 Markdown」），得到一个备份文件
2. 在新实例右上角点「数据」→「导入备份…」，选中这个文件，列表会自动刷新
3. 已存在的便签按 id 跳过，不会重复导入

勾上「包含图片与附件」时，附件会以内嵌 data URI 写进备份文件，不依赖旧实例的存储；不勾则只迁移文字。

**导出的文件是什么格式？能导入别的项目或 app 吗？**

- **JSON**（`jishiben-backup-日期.json`）：完整备份。自描述结构，时间用 ISO 8601，正文 `content` 是 Markdown 原文，附件用标准 data URI 内嵌。任何编程语言都能直接解析，适合长期归档或写脚本转成别的格式。
- **Markdown**（`jishiben-backup-日期.md`）：单个纯文本文件，标准 YAML front matter + 每条便签一个 `# 标题` 块，元数据放在 HTML 注释里。大多数支持 Markdown 导入的笔记工具都能直接读取，人也能直接打开看。

导入同样宽容：除本项目导出的两种文件外，其他 app 导出的 Markdown（按 `---` 分节、`#` 作标题），以及含 `title` / `content`（或 `name` / `body` / `text`）的 JSON 数组都能导入。想从别的笔记 app 迁进来，直接把它的 Markdown 导出文件交给「导入备份…」即可。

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
3. 想同时自动部署到自己的 Cloudflare，按上文「自动部署」配置 2 个 Secrets 即可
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
| GET | `/api/files/:id?token=` | 读取文件（`token` 为该文件专用的只读令牌，不含主密钥） |
| DELETE | `/api/files/:id` | 删除文件 |
| POST | `/api/import` | 批量导入便签（备份还原 / 迁移），body 为 `{ notes: [...], mode: "skip" \| "overwrite" }`；同 id 默认跳过，返回新增 / 跳过 / 覆盖条数 |
| GET | `/api/health` | 校验密钥 |

欢迎提 Issue 和 PR。
