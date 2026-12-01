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

/* 未修改的占位密钥（或明显是示例值），视为"未配置"，应用锁定直到部署者设置真实密钥。
 * 用前缀匹配，覆盖 CHANGE_ME / change-me-to-... 等各种占位写法。 */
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
/** 恒定时间字符串比较，防时序攻击 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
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

/** 统一鉴权中间件：Authorization: Bearer <key>，文件读取兼容 ?token=
 *  SECRET_KEY 无论配置为 Secret（密钥）还是 Text（文本）类型，env 中都可读取为字符串，
 *  这里统一转成字符串处理，避免 Text 类型被解析成 JSON 数字时报错。 */
app.use('/api/*', async (c, next) => {
  try {
    await ensureSchema(c.env.DB);
  } catch (err) {
    console.error('[middleware] DB init error:', err);
    return c.json({ error: 'DB_INIT_FAILED', message: '数据库初始化失败，请稍后重试' }, 500);
  }

  const secret = String(c.env.SECRET_KEY ?? '').trim();
  if (isPlaceholder(secret)) {
    return c.json(
      { error: 'NOT_CONFIGURED', message: '应用还未配置访问密钥，请在 Cloudflare Dashboard 中修改 SECRET_KEY' },
      503
    );
  }

  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : (c.req.query('token') ?? '');
  if (!token || !safeEqual(token, secret)) {
    return c.json({ error: 'UNAUTHORIZED', message: '访问密钥无效' }, 401);
  }
  await next();
});

/* ---------- 健康检查：前端用它校验密钥 ---------- */
app.get('/api/health', (c) => c.json({ ok: true, serverTime: Date.now() }));

/* ---------- 便签 CRUD ---------- */
app.get('/api/notes', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  const base =
    'SELECT id, title, substr(content, 1, 120) AS excerpt, created_at, updated_at, version FROM notes';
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

  await c.env.DB.prepare(
    'UPDATE notes SET title = ?, content = ?, updated_at = ?, version = ? WHERE id = ?'
  ).bind(title, content, t, nextVersion, id).run();

  return c.json({ note: { ...existing, title, content, updated_at: t, version: nextVersion } });
});

app.delete('/api/notes/:id', async (c) => {
  const id = c.req.param('id');
  const { results } = await c.env.DB.prepare('SELECT stored_name FROM files WHERE note_id = ?').bind(id).all<{
    stored_name: string;
  }>();
  for (const f of results) await c.env.FILES.delete(f.stored_name);
  await c.env.DB.prepare('DELETE FROM files WHERE note_id = ?').bind(id).run();
  const r = await c.env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
  if ((r.meta.changes ?? 0) === 0) return c.json({ error: 'NOT_FOUND', message: '便签不存在' }, 404);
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
  const notes = raw.map((item: any) => ({
    id: typeof item?.id === 'string' && item.id ? item.id : crypto.randomUUID(),
    title: typeof item?.title === 'string' ? item.title : '',
    content: typeof item?.content === 'string' ? item.content : '',
    created_at: num(item?.created_at, t),
    updated_at: num(item?.updated_at, t),
    version: Math.max(1, Math.floor(num(item?.version, 1))),
  }));

  const find = c.env.DB.prepare('SELECT id FROM notes WHERE id = ?');
  const insert = c.env.DB.prepare(
    'INSERT INTO notes (id, title, content, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const update = c.env.DB.prepare(
    'UPDATE notes SET title = ?, content = ?, updated_at = ?, version = ? WHERE id = ?'
  );
  let imported = 0;
  let skipped = 0;
  let overwritten = 0;
  for (const note of notes) {
    const existing = await find.bind(note.id).first();
    if (existing) {
      if (mode === 'skip') {
        skipped++;
        continue;
      }
      await update.bind(note.title, note.content, note.updated_at, note.version, note.id).run();
      overwritten++;
    } else {
      await insert
        .bind(note.id, note.title, note.content, note.created_at, note.updated_at, note.version)
        .run();
      imported++;
    }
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

  await c.env.FILES.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type || 'application/octet-stream' },
  });
  await c.env.DB.prepare(
    'INSERT INTO files (id, stored_name, original_name, mime_type, size, note_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, key, file.name, file.type || 'application/octet-stream', file.size, noteId, Date.now()).run();

  const token = encodeURIComponent((c.req.header('Authorization') ?? '').slice(7));
  return c.json(
    { file: { id, name: file.name, mime: file.type, size: file.size, url: `/api/files/${id}?token=${token}` } },
    201
  );
});

app.get('/api/files/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(c.req.param('id')).first<FileRow>();
  if (!row) return c.text('Not Found', 404);
  const obj = await c.env.FILES.get(row.stored_name);
  if (!obj) return c.text('Not Found', 404);

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('Content-Type', row.mime_type);
  headers.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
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
