import { Hono } from 'hono';

/* ------------------------------------------------------------------ */
/* 类型定义                                                             */
/* ------------------------------------------------------------------ */
export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  /** Cloudflare 的「密钥 / Secret」与「文本 / Text」两种变量类型都支持。
   *  Text 类型若被填成纯数字等值，env 中可能不是字符串，故统一用 String() 转换后再使用。 */
  SECRET_KEY?: unknown;
  MAX_FILE_SIZE?: unknown;
  /** 四个限流 binding 由 wrangler.jsonc 的 ratelimits 注入；缺失或调用异常时按故障策略处理。 */
  PREAUTH_IP_LIMITER?: RateLimit;
  API_LIMITER?: RateLimit;
  IMPORT_LIMITER?: RateLimit;
  UPLOAD_LIMITER?: RateLimit;
}

interface NoteRow {
  id: string;
  title: string;
  content: string;
  created_at: number;
  updated_at: number;
  version: number;
}

interface FileRow {
  id: string;
  stored_name: string;
  original_name: string;
  mime_type: string;
  size: number;
  note_id: string | null;
  created_at: number;
}

/* 未修改的占位密钥或示例值，视为「未配置」，应用锁定直到部署者设置自己的密钥。 */
function isPlaceholder(secret: string): boolean {
  const s = secret.trim().toLowerCase();
  return !s || /^(change[-_]?me|please[-_]?change[-_]?me|your[-_]?secret|replace[-_]?me)/.test(s);
}

/** 单个上传文件大小上限，单位 MB（变量 MAX_FILE_SIZE，默认 20）。
 *  数值 <= 1024 视为 MB；更大的数值按「字节」解释，兼容旧版以字节为单位的配置。 */
function parseMaxFileSize(raw: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 20 * 1024 * 1024;
  return Math.floor(n <= 1024 ? n * 1024 * 1024 : n);
}

/* ------------------------------------------------------------------ */
/* 工具                                                                 */
/* ------------------------------------------------------------------ */
const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 先取 SHA-256 摘要再比较：长度固定，不泄露密钥长度信息。 */
async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(a)),
    crypto.subtle.digest('SHA-256', encoder.encode(b)),
  ]);
  const da = new Uint8Array(ha);
  const db = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
  return diff === 0;
}

/** 文件只读令牌：用主密钥对文件 id 做 HMAC 派生。
 *  URL 里不再出现主密钥；令牌只对这一个文件的读取接口有效，且不含过期时间，
 *  便签里保存的图片链接可以长期正常显示。旧链接里的主密钥仍兼容，属于过渡期兼容。 */
async function fileToken(secret: string, id: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(`jishiben:file:${id}`));
  return base64url(new Uint8Array(sig)).slice(0, 32);
}

/** 允许 inline 展示的类型，其余一律附件下载；image/svg+xml 能携带脚本，故意排除。 */
const INLINE_MIME =
  /^(image\/(png|jpe?g|gif|webp|avif|bmp|heic|heif|tiff)|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm|aac|flac)|application\/pdf)$/i;
/** 无论客户端自报什么 MIME，这些扩展名都强制当作二进制附件 */
const DANGEROUS_EXT = /\.(html?|xhtml|shtml|svg|svgz|xml|js|mjs|cjs|jsp|php|phtml|hta|swf)$/i;

function fileResponseMeta(name: string, mime: string): { contentType: string; inline: boolean } {
  const dangerous = DANGEROUS_EXT.test(name);
  const inline = !dangerous && INLINE_MIME.test(mime);
  return { contentType: inline ? mime : 'application/octet-stream', inline };
}

/* ------------------------------------------------------------------ */
/* 限流                                                                 */
/* ------------------------------------------------------------------ */

/** 统一 429。binding 不提供精确剩余次数或重置时间，不伪造 Retry-After。 */
const RATE_LIMITED = { error: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' } as const;

type LimiterName = 'preauth-ip' | 'api' | 'import' | 'upload';
type RouteClass = 'api' | 'import' | 'upload';
type LimitResult = 'ok' | 'limited' | 'error';

/** 只把摘要用作计数 key：原始密钥、认证头、附件 token、原始 IP 都不进 key / 日志 / 响应。 */
async function digestKey(prefix: string, value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(`${prefix}:${value}`));
  return `${prefix}:${base64url(new Uint8Array(buf))}`;
}

/** 日志只记 limiter 名称、路由类别和错误类别，不含任何可还原身份的值。 */
function logLimitError(limiter: LimiterName, route: RouteClass, err: unknown): void {
  const kind = typeof err === 'string' ? err : err instanceof Error ? err.name : typeof err;
  console.warn('[ratelimit]', JSON.stringify({ limiter, route, error: kind }));
}

/** limiter 缺失或抛错时返回 error，由调用方按 fail-open / fail-closed 约定决定。 */
async function checkLimit(
  limiter: RateLimit | undefined,
  key: string,
  name: LimiterName,
  route: RouteClass
): Promise<LimitResult> {
  if (!limiter) {
    logLimitError(name, route, 'MISSING_BINDING');
    return 'error';
  }
  try {
    const { success } = await limiter.limit({ key });
    return success ? 'ok' : 'limited';
  } catch (err) {
    logLimitError(name, route, err);
    return 'error';
  }
}

/** 惰性建表：一键部署 / 新建 D1 后首次请求自动完成初始化。
 *  逐条执行而非 db.exec(多条SQL)，兼容 wrangler dev 的本地 D1 模拟。 */
let schemaReady: Promise<void> | null = null;
function ensureSchema(db: D1Database): Promise<void> {
  if (!schemaReady) {
    const p: Promise<void> = (async () => {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS notes (
             id          TEXT PRIMARY KEY,
             title       TEXT NOT NULL DEFAULT '',
             content     TEXT NOT NULL DEFAULT '',
             created_at  INTEGER NOT NULL,
             updated_at  INTEGER NOT NULL,
             version     INTEGER NOT NULL DEFAULT 1
           )`
        )
        .run();
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS files (
             id            TEXT PRIMARY KEY,
             stored_name   TEXT NOT NULL,
             original_name TEXT NOT NULL,
             mime_type     TEXT NOT NULL,
             size          INTEGER NOT NULL,
             note_id       TEXT,
             created_at    INTEGER NOT NULL
           )`
        )
        .run();
    })().catch((err) => {
      console.error('[ensureSchema] failed:', err instanceof Error ? err.stack ?? err.message : String(err));
      schemaReady = null;
      throw err;
    });
    schemaReady = p;
  }
  return schemaReady;
}

/* ------------------------------------------------------------------ */
/* 应用                                                                 */
/* ------------------------------------------------------------------ */
const app = new Hono<{ Bindings: Env }>();
/** 弱密钥提示只在首个实例里打一次日志，避免刷屏 */
let weakKeyWarned = false;

/** API 统一响应头。静态资源由 Workers Static Assets 托管，其安全头由构建产物里的 _headers 提供。 */
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Frame-Options', 'DENY');
});

/** /api/* 统一中间件：IP 预限流 → 鉴权 → 实例级 / 高成本路由限流 → 建表与业务处理。
 *  预限流在比对密钥之前，触发上限后即使带正确密钥也会暂时返回 429。
 *  SECRET_KEY 无论配置为 Secret（密钥）还是 Text（文本）类型，env 中都可读取为字符串。 */
app.use('/api/*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  const route: RouteClass =
    c.req.method === 'POST' && path === '/api/import'
      ? 'import'
      : c.req.method === 'POST' && path === '/api/files'
        ? 'upload'
        : 'api';

  // 1. 只信 Cloudflare 提供的来源 IP；本地开发没有该头时用固定测试 key，
  //    绝不退回客户端可伪造的 X-Forwarded-For。此处尚未比对任何凭据。
  const ip = c.req.header('CF-Connecting-IP') ?? '';
  const ipKey = await digestKey('preauth-ip', ip || 'local-dev');
  const pre = await checkLimit(c.env.PREAUTH_IP_LIMITER, ipKey, 'preauth-ip', route);
  if (pre === 'limited') return c.json(RATE_LIMITED, 429);
  // 预限流依赖异常：继续校验凭据，但错误凭据不再按常规 401 处理
  const preauthDegraded = pre === 'error';

  // 2. 鉴权：Authorization: Bearer <key>；文件读取兼容 ?token= 只读令牌
  const secret = String(c.env.SECRET_KEY ?? '').trim();
  if (isPlaceholder(secret)) {
    return c.json(
      { error: 'NOT_CONFIGURED', message: '应用还未配置访问密钥，请在 Cloudflare Dashboard 中修改 SECRET_KEY' },
      503
    );
  }
  // 不强制长度，但短口令在近似限流下仍可能被猜出：仅在日志里提示一次，不影响鉴权与响应
  if (secret.length < 12 && !weakKeyWarned) {
    weakKeyWarned = true;
    console.warn('[jishiben] SECRET_KEY 较短，建议用 openssl rand -hex 32 生成随机长串');
  }

  const header = c.req.header('Authorization') ?? '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  // 主密钥只接受 Authorization 头：不再让 ?token= 成为所有 /api/* 的通用凭证，
  // 避免密钥出现在访问日志、浏览器历史与 Referer 里。
  let allowed = !!bearer && (await safeEqual(bearer, secret));
  if (!allowed && c.req.method === 'GET') {
    // URL 里的 ?token= 只对文件读取接口有效（<img> 无法设置 Authorization 头）
    const match = /^\/api\/files\/([^/]+)$/.exec(new URL(c.req.url).pathname);
    if (match) {
      const token = c.req.query('token') ?? '';
      if (token) {
        const id = decodeURIComponent(match[1]);
        // 新链接用按文件派生的只读令牌；旧便签里以主密钥作 token 的链接为过渡期兼容
        allowed =
          (await safeEqual(token, await fileToken(secret, id))) || (await safeEqual(token, secret));
      }
    }
  }
  if (!allowed) {
    // 预限流失效期间，错误凭据按约定 fail-closed 返回通用 503，不继续常规 401 处理
    if (preauthDegraded) {
      return c.json({ error: 'SERVICE_UNAVAILABLE', message: '服务暂时不可用，请稍后重试' }, 503);
    }
    return c.json({ error: 'UNAUTHORIZED', message: '访问密钥无效' }, 401);
  }

  // 3. 认证成功后检查实例级一般限额与导入 / 上传专属限额。
  //    项目是单密钥设计，因此这是「整个部署实例」的额度，不是每用户额度。
  //    四个 binding 各有独立 namespace，共用同一实例 key 也不会串计数；
  //    不用 note/file id 当身份，避免换 id 就获得新额度。
  const installationKey = await digestKey('installation', secret);
  const general = await checkLimit(c.env.API_LIMITER, installationKey, 'api', route);
  if (general === 'limited') return c.json(RATE_LIMITED, 429);
  if (route !== 'api') {
    const name: LimiterName = route;
    const limiter = route === 'import' ? c.env.IMPORT_LIMITER : c.env.UPLOAD_LIMITER;
    const extra = await checkLimit(limiter, installationKey, name, route);
    if (extra === 'limited') return c.json(RATE_LIMITED, 429);
  }

  // 4. 全部通过后才初始化 D1、进入业务处理（请求体解析在各 handler 内）
  try {
    await ensureSchema(c.env.DB);
  } catch (err) {
    console.error('[middleware] DB init error:', err);
    return c.json({ error: 'DB_INIT_FAILED', message: '数据库初始化失败，请稍后重试' }, 500);
  }
  await next();
});

/* ---------- 健康检查：前端校验密钥并取回上传大小限制 ---------- */
app.get('/api/health', (c) =>
  c.json({
    ok: true,
    serverTime: Date.now(),
    maxFileSize: parseMaxFileSize(String(c.env.MAX_FILE_SIZE ?? '')),
  })
);

/* ---------- 便签 CRUD ---------- */
app.get('/api/notes', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  const full = c.req.query('full') === '1';
  const base = full
    ? 'SELECT * FROM notes'
    : 'SELECT id, title, substr(content, 1, 120) AS excerpt, created_at, updated_at, version FROM notes';
  // 用 instr() 做字面量匹配，避免 LIKE 通配符被当作搜索语法；lower() 让英文不区分大小写
  const stmt = q
    ? c.env.DB.prepare(
        `${base} WHERE instr(lower(title), lower(?)) > 0 OR instr(lower(content), lower(?)) > 0 ORDER BY updated_at DESC`
      ).bind(q, q)
    : c.env.DB.prepare(`${base} ORDER BY updated_at DESC`);
  const { results } = await stmt.all();
  return c.json({ notes: results });
});

app.get('/api/notes/:id', async (c) => {
  const note = await c.env.DB.prepare('SELECT * FROM notes WHERE id = ?').bind(c.req.param('id')).first<NoteRow>();
  if (!note) return c.json({ error: 'NOT_FOUND', message: '便签不存在' }, 404);
  return c.json({ note });
});

app.post('/api/notes', async (c) => {
  let title = '';
  let content = '';
  const body = await c.req.json().catch(() => null);
  if (body) {
    if (typeof body.title === 'string') title = body.title;
    if (typeof body.content === 'string') content = body.content;
  }
  const t = Date.now();
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO notes (id, title, content, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, 1)'
  ).bind(id, title, content, t, t).run();
  return c.json({ note: { id, title, content, created_at: t, updated_at: t, version: 1 } }, 201);
});

app.put('/api/notes/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT * FROM notes WHERE id = ?').bind(id).first<NoteRow>();
  if (!existing) return c.json({ error: 'NOT_FOUND', message: '便签不存在' }, 404);

  const body: any = await c.req.json().catch(() => ({}));
  const force = body?.force === true;
  const clientVersion = Number(body?.version);
  if (!force && Number.isFinite(clientVersion) && clientVersion !== existing.version) {
    return c.json({ error: 'VERSION_CONFLICT', message: '该便签已在其他设备更新', note: existing }, 409);
  }

  const title = typeof body?.title === 'string' ? body.title : existing.title;
  const content = typeof body?.content === 'string' ? body.content : existing.content;
  const t = Date.now();
  const nextVersion = existing.version + 1;

  // 原子化的比较并交换：版本号写进 WHERE，避免「先查后写」的 TOCTOU 导致静默覆盖
  const r = await c.env.DB.prepare(
    'UPDATE notes SET title = ?, content = ?, updated_at = ?, version = ? WHERE id = ? AND version = ?'
  ).bind(title, content, t, nextVersion, id, existing.version).run();
  if ((r.meta.changes ?? 0) === 0) {
    const latest = await c.env.DB.prepare('SELECT * FROM notes WHERE id = ?').bind(id).first<NoteRow>();
    return c.json(
      { error: 'VERSION_CONFLICT', message: '该便签已在其他设备更新', note: latest ?? existing },
      409
    );
  }

  return c.json({ note: { ...existing, title, content, updated_at: t, version: nextVersion } });
});

app.delete('/api/notes/:id', async (c) => {
  const id = c.req.param('id');
  // 先确认便签存在，避免删除请求对不存在的 id 也产生副作用
  if (!(await c.env.DB.prepare('SELECT 1 FROM notes WHERE id = ?').bind(id).first())) {
    return c.json({ error: 'NOT_FOUND', message: '便签不存在' }, 404);
  }
  const { results } = await c.env.DB.prepare('SELECT stored_name FROM files WHERE note_id = ?').bind(id).all<{
    stored_name: string;
  }>();
  // 两条删除放在同一个 batch 里原子生效，避免中途失败留下孤儿记录
  for (const f of results) await c.env.FILES.delete(f.stored_name);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM files WHERE note_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

/* ---------- 批量导入（备份还原 / 跨部署迁移） ---------- */
app.post('/api/import', async (c) => {
  const body: any = await c.req.json().catch(() => null);
  const raw = body?.notes;
  if (!Array.isArray(raw)) {
    return c.json({ error: 'INVALID_IMPORT', message: '缺少 notes 数组' }, 400);
  }
  if (raw.length > 2000) {
    return c.json({ error: 'TOO_MANY', message: '单次最多导入 2000 条便签' }, 413);
  }
  const mode = body?.mode === 'overwrite' ? 'overwrite' : 'skip';
  const t = Date.now();
  const num = (value: any, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const mapped = raw.map((item: any) => ({
    id: typeof item?.id === 'string' && item.id ? item.id : crypto.randomUUID(),
    title: typeof item?.title === 'string' ? item.title : '',
    content: typeof item?.content === 'string' ? item.content : '',
    created_at: num(item?.created_at, t),
    updated_at: num(item?.updated_at, t),
    version: Math.max(1, Math.floor(num(item?.version, 1))),
  }));
  // 同一批里出现重复 id 时保留首条，避免 batch 内主键冲突；与 Node 版语义一致。
  // 用 seen 集合而非 Map 覆盖，保证按输入顺序保留第一次出现的那条。
  const seen = new Set<string>();
  const notes = mapped.filter((n) => {
    if (seen.has(n.id)) return false;
    seen.add(n.id);
    return true;
  });

  const insertSql =
    'INSERT INTO notes (id, title, content, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?)';
  const updateSql = 'UPDATE notes SET title = ?, content = ?, updated_at = ?, version = ? WHERE id = ?';
  let imported = 0;
  let skipped = 0;
  let overwritten = 0;

  // D1 单次请求有子请求上限：分批 + db.batch() 原子写入，避免大备份中途失败留下半导入状态
  // 100 正好卡在 D1 单批语句上限，留一半余量，避免平台计数口径变化导致整批失败
  const BATCH = 50;
  for (let i = 0; i < notes.length; i += BATCH) {
    const slice = notes.slice(i, i + BATCH);
    const placeholders = slice.map(() => '?').join(',');
    const found = await c.env.DB.prepare(`SELECT id, version FROM notes WHERE id IN (${placeholders})`)
      .bind(...slice.map((n) => n.id))
      .all<{ id: string; version: number }>();
    const existing = new Map(found.results.map((r) => [r.id, r.version]));
    const statements: D1PreparedStatement[] = [];
    for (const note of slice) {
      if (existing.has(note.id)) {
        if (mode === 'skip') {
          skipped++;
          continue;
        }
        // 覆盖时版本只增不减，避免导入旧备份把 version 往回拨，破坏乐观锁
        const version = Math.max(existing.get(note.id)!, note.version) + 1;
        statements.push(
          c.env.DB.prepare(updateSql).bind(note.title, note.content, note.updated_at, version, note.id)
        );
        overwritten++;
      } else {
        statements.push(
          c.env.DB.prepare(insertSql).bind(
            note.id,
            note.title,
            note.content,
            note.created_at,
            note.updated_at,
            note.version
          )
        );
        imported++;
      }
    }
    if (statements.length) await c.env.DB.batch(statements);
  }
  return c.json({ imported, skipped, overwritten, total: notes.length });
});

/* ---------- 文件上传 / 读取 / 删除 ---------- */
app.post('/api/files', async (c) => {
  const form = await c.req.parseBody().catch(() => null);
  const file = form?.['file'];
  if (!(file instanceof File)) {
    return c.json({ error: 'NO_FILE', message: '没有收到文件' }, 400);
  }
  const maxSize = parseMaxFileSize(String(c.env.MAX_FILE_SIZE ?? ''));
  if (file.size > maxSize) {
    return c.json({ error: 'TOO_LARGE', message: `文件超过大小限制 (${Math.round(maxSize / 1024 / 1024)}MB)` }, 413);
  }

  const id = crypto.randomUUID();
  const ext = file.name.includes('.') ? '.' + file.name.split('.').pop()!.slice(0, 16) : '';
  const key = id + ext;
  const noteId = typeof form?.['note_id'] === 'string' ? form['note_id'] : null;
  // 便签不存在时不落库，避免产生无法在界面上管理的孤儿文件
  if (noteId && !(await c.env.DB.prepare('SELECT 1 FROM notes WHERE id = ?').bind(noteId).first())) {
    return c.json({ error: 'NOTE_NOT_FOUND', message: '便签不存在' }, 404);
  }

  await c.env.FILES.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type || 'application/octet-stream' },
  });
  try {
    await c.env.DB.prepare(
      'INSERT INTO files (id, stored_name, original_name, mime_type, size, note_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, key, file.name, file.type || 'application/octet-stream', file.size, noteId, Date.now()).run();
  } catch (err) {
    // 元数据写入失败时回收已写入的 R2 对象，避免留下界面无法管理的孤儿文件
    await c.env.FILES.delete(key);
    throw err;
  }

  const secret = String(c.env.SECRET_KEY ?? '').trim();
  const token = await fileToken(secret, id);
  return c.json(
    { file: { id, name: file.name, mime: file.type, size: file.size, url: `/api/files/${id}?token=${token}` } },
    201
  );
});

/* ---------- 附件列表：按便签筛选，供编辑器的附件面板管理 ---------- */
app.get('/api/files', async (c) => {
  const noteId = c.req.query('note_id') ?? '';
  const stmt = noteId
    ? c.env.DB.prepare('SELECT * FROM files WHERE note_id = ? ORDER BY created_at DESC').bind(noteId)
    : c.env.DB.prepare('SELECT * FROM files ORDER BY created_at DESC');
  const { results } = await stmt.all<FileRow>();
  const secret = String(c.env.SECRET_KEY ?? '').trim();
  const files = await Promise.all(
    results.map(async (row) => ({
      id: row.id,
      name: row.original_name,
      mime: row.mime_type,
      size: row.size,
      created_at: row.created_at,
      url: `/api/files/${row.id}?token=${await fileToken(secret, row.id)}`,
    }))
  );
  return c.json({ files });
});

app.get('/api/files/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(c.req.param('id')).first<FileRow>();
  if (!row) return c.text('Not Found', 404);
  const obj = await c.env.FILES.get(row.stored_name);
  if (!obj) return c.text('Not Found', 404);

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  const { contentType, inline } = fileResponseMeta(row.original_name, row.mime_type);
  headers.set('Content-Type', contentType);
  headers.set(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.original_name)}`
  );
  headers.set('X-Content-Type-Options', 'nosniff');
  // 纵深防御：即使有人上传了 HTML，同源打开也执行不了脚本
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox; form-action 'none'; base-uri 'none'");
  headers.set('Referrer-Policy', 'no-referrer');
  return new Response(obj.body, { headers });
});

app.delete('/api/files/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT stored_name FROM files WHERE id = ?')
    .bind(c.req.param('id'))
    .first<FileRow>();
  if (!row) return c.json({ error: 'NOT_FOUND' }, 404);
  await c.env.FILES.delete(row.stored_name);
  await c.env.DB.prepare('DELETE FROM files WHERE id = ?').bind(c.req.param('id')).run();
  return c.json({ ok: true });
});

/* ---------- 兜底：未知 API 路径 ---------- */
app.all('/api/*', (c) => c.json({ error: 'NOT_FOUND', message: '接口不存在' }, 404));

export default app;
