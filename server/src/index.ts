import express, { type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PORT, MAX_FILE_SIZE, UPLOAD_DIR, WEB_DIST, SECRET_KEY } from './config.js';
import { db, type NoteRow, type FileRow } from './db.js';
import { requireAuth, isValidSecret, safeEqual } from './auth.js';

const app = express();

// 经 nginx 反代时按 X-Forwarded-For 识别客户端 IP，避免限流退化成所有请求共用的全局桶。
// 默认只信任回环代理（本机 nginx）；容器里走 Docker 网关时，可用 TRUST_PROXY 指定可信网段，
// 例如 TRUST_PROXY=172.16.0.0/12,10.0.0.0/8。公网直连时不接受伪造的转发头。
const trustProxyEnv = (process.env.TRUST_PROXY || '').trim();
app.set(
  'trust proxy',
  trustProxyEnv ? trustProxyEnv.split(',').map((s) => s.trim()).filter(Boolean) : 'loopback'
);

/* ------------------------------------------------------------------ */
/* 安全响应头                                                          */
/* ------------------------------------------------------------------ */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', CSP);
  next();
});

// 失败请求专用限流桶：只统计 4xx/5xx 响应，专门压住密钥猜测（401），
// 与下面宽松的通用桶互不干扰，正常轮询与自动保存不会被误伤。
const authFailLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: '失败请求过于频繁，请稍后再试' },
});
// 通用限流：前后端同源部署（开发时 Vite 代理 /api），不需要 CORS；
// 限额取宽松值，避免多设备轮询 + 自动保存被误伤。
const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: '请求过于频繁，请稍后再试' },
});

// JSON 解析放在限流之后；默认 1MB，只有 /api/import 在鉴权之后放宽到 50MB，
// 避免未登录请求先被读进 50MB 内存。multer 的 multipart 不经过 express.json。
const jsonSmall = express.json({ limit: '1mb' });
const jsonImport = express.json({ limit: '50mb' });
app.use('/api', authFailLimiter, apiLimiter);

/* ------------------------------------------------------------------ */
/* 工具                                                                 */
/* ------------------------------------------------------------------ */
const now = () => Date.now();
const uid = () => crypto.randomUUID();

/** 文件只读令牌：用主密钥对文件 id 做 HMAC 派生。
 *  URL 里不再出现主密钥；令牌只对这一个文件的读取接口有效，且不含过期时间，
 *  便签里保存的图片链接可以长期正常显示。旧链接里的主密钥仍兼容，属于过渡期兼容。 */
function fileToken(id: string): string {
  return crypto
    .createHmac('sha256', SECRET_KEY)
    .update(`jishiben:file:${id}`)
    .digest('base64url')
    .slice(0, 32);
}

/** 允许在浏览器里 inline 展示的类型，其余一律作为附件下载。
 *  image/svg+xml 可以携带脚本，故意不列入白名单。 */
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
/* 认证健康检查：前端用它判断密钥是否正确，并取回上传大小限制          */
/* ------------------------------------------------------------------ */
app.get('/api/health', requireAuth, (_req: Request, res: Response) => {
  res.json({ ok: true, serverTime: now(), maxFileSize: MAX_FILE_SIZE });
});

/* ------------------------------------------------------------------ */
/* 便签 CRUD                                                            */
/* ------------------------------------------------------------------ */

// 列表：默认只返回元数据；full=1 时返回全文（导出用，避免 N+1 请求）
app.get('/api/notes', requireAuth, (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const full = req.query.full === '1';
  const base = full
    ? 'SELECT * FROM notes'
    : 'SELECT id, title, substr(content, 1, 120) AS excerpt, created_at, updated_at, version FROM notes';
  // 用 instr() 做字面量匹配，避免 LIKE 通配符被当作搜索语法；lower() 让英文不区分大小写
  const rows = (q
    ? db
        .prepare(
          `${base} WHERE instr(lower(title), lower(?)) > 0 OR instr(lower(content), lower(?)) > 0 ORDER BY updated_at DESC`
        )
        .all(q, q)
    : db.prepare(`${base} ORDER BY updated_at DESC`).all()) as Array<
    Omit<NoteRow, 'content'> & { excerpt: string }
  >;
  res.json({ notes: rows });
});

// 单条：含正文
app.get('/api/notes/:id', requireAuth, (req: Request, res: Response) => {
  const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as NoteRow | undefined;
  if (!row) return res.status(404).json({ error: 'NOT_FOUND', message: '便签不存在' });
  res.json({ note: row });
});

// 新建
app.post('/api/notes', requireAuth, jsonSmall, (req: Request, res: Response) => {
  const title = typeof req.body?.title === 'string' ? req.body.title : '';
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  const t = now();
  const note: NoteRow = {
    id: uid(),
    title,
    content,
    created_at: t,
    updated_at: t,
    version: 1,
  };
  db.prepare(
    'INSERT INTO notes (id, title, content, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(note.id, note.title, note.content, note.created_at, note.updated_at, note.version);
  res.status(201).json({ note });
});

// 更新（带 version 乐观锁，冲突返回 409）
app.put('/api/notes/:id', requireAuth, jsonSmall, (req: Request, res: Response) => {
  const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as NoteRow | undefined;
  if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: '便签不存在' });

  const clientVersion = Number(req.body?.version);
  const force = req.body?.force === true;
  if (!force && Number.isFinite(clientVersion) && clientVersion !== existing.version) {
    return res.status(409).json({
      error: 'VERSION_CONFLICT',
      message: '该便签已在其他设备更新',
      note: existing,
    });
  }

  const title = typeof req.body?.title === 'string' ? req.body.title : existing.title;
  const content = typeof req.body?.content === 'string' ? req.body.content : existing.content;
  const t = now();
  const nextVersion = existing.version + 1;

  // 原子化的比较并交换：版本号写进 WHERE，避免「先查后写」的 TOCTOU 导致静默覆盖
  const result = db
    .prepare(
      'UPDATE notes SET title = ?, content = ?, updated_at = ?, version = ? WHERE id = ? AND version = ?'
    )
    .run(title, content, t, nextVersion, existing.id, existing.version);
  if (result.changes === 0) {
    const latest = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as NoteRow | undefined;
    return res.status(409).json({
      error: 'VERSION_CONFLICT',
      message: '该便签已在其他设备更新',
      note: latest ?? existing,
    });
  }

  res.json({
    note: { ...existing, title, content, updated_at: t, version: nextVersion },
  });
});

// 删除（同时清理其关联的文件）
app.delete('/api/notes/:id', requireAuth, (req: Request, res: Response) => {
  // 先确认便签存在，避免删除请求对不存在的 id 也产生副作用
  if (!db.prepare('SELECT 1 FROM notes WHERE id = ?').get(req.params.id)) {
    return res.status(404).json({ error: 'NOT_FOUND', message: '便签不存在' });
  }
  const files = db.prepare('SELECT stored_name FROM files WHERE note_id = ?').all(req.params.id) as {
    stored_name: string;
  }[];
  for (const f of files) {
    try {
      fs.unlinkSync(path.join(UPLOAD_DIR, f.stored_name));
    } catch {
      /* 文件可能已不存在，忽略 */
    }
  }
  db.transaction(() => {
    db.prepare('DELETE FROM files WHERE note_id = ?').run(req.params.id);
    db.prepare('DELETE FROM notes WHERE id = ?').run(req.params.id);
  })();
  res.json({ ok: true });
});

// 批量导入：前端把 JSON / Markdown 统一解析成 { notes: [...] } 后分批提交。
// 保留原 id 与创建/更新时间，便于跨部署迁移后仍能与原实例对应；同 id 默认跳过，避免重复导入。
app.post('/api/import', requireAuth, jsonImport, (req: Request, res: Response) => {
  const raw = req.body?.notes;
  if (!Array.isArray(raw)) {
    return res.status(400).json({ error: 'INVALID_IMPORT', message: '缺少 notes 数组' });
  }
  if (raw.length > 2000) {
    return res.status(413).json({ error: 'TOO_MANY', message: '单次最多导入 2000 条便签' });
  }
  const mode: 'skip' | 'overwrite' = req.body?.mode === 'overwrite' ? 'overwrite' : 'skip';
  const t = now();
  const num = (value: any, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const mapped = raw.map((item: any) => ({
    id: typeof item?.id === 'string' && item.id ? item.id : uid(),
    title: typeof item?.title === 'string' ? item.title : '',
    content: typeof item?.content === 'string' ? item.content : '',
    created_at: num(item?.created_at, t),
    updated_at: num(item?.updated_at, t),
    version: Math.max(1, Math.floor(num(item?.version, 1))),
  }));
  // 同一批里出现重复 id 时保留首条，避免主键冲突导致整批失败；与 Workers 版语义一致。
  // 用 seen 集合而非 Map 覆盖，保证按输入顺序保留第一次出现的那条。
  const seen = new Set<string>();
  const notes = mapped.filter((n) => {
    if (seen.has(n.id)) return false;
    seen.add(n.id);
    return true;
  });

  const exists = db.prepare('SELECT version FROM notes WHERE id = ?') as {
    get: (id: string) => { version: number } | undefined;
  };
  const insert = db.prepare(
    'INSERT INTO notes (id, title, content, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const update = db.prepare(
    'UPDATE notes SET title = ?, content = ?, updated_at = ?, version = ? WHERE id = ?'
  );
  let imported = 0;
  let skipped = 0;
  let overwritten = 0;
  db.transaction(() => {
    for (const note of notes) {
      const existing = exists.get(note.id);
      if (existing) {
        if (mode === 'skip') {
          skipped++;
          continue;
        }
        // 覆盖时版本只增不减，避免导入旧备份把 version 往回拨，破坏乐观锁
        update.run(
          note.title,
          note.content,
          note.updated_at,
          Math.max(existing.version, note.version) + 1,
          note.id
        );
        overwritten++;
      } else {
        insert.run(note.id, note.title, note.content, note.created_at, note.updated_at, note.version);
        imported++;
      }
    }
  })();
  res.json({ imported, skipped, overwritten, total: notes.length });
});

/* ------------------------------------------------------------------ */
/* 文件（图片 / 附件）上传与读取                                        */
/* 文件读取走 API 而不是静态目录，保证图片 URL 也受密钥保护           */
/* ------------------------------------------------------------------ */
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).slice(0, 16);
    cb(null, `${uid()}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
});

app.post('/api/files', requireAuth, upload.single('file'), (req: Request, res: Response) => {
  if (!req.file) return res.status(400).json({ error: 'NO_FILE', message: '没有收到文件' });
  const noteId = typeof req.body?.note_id === 'string' ? req.body.note_id : null;
  // 便签不存在时不落库，避免产生无法在界面上管理的孤儿文件
  if (noteId && !db.prepare('SELECT 1 FROM notes WHERE id = ?').get(noteId)) {
    try {
      fs.unlinkSync(req.file.path);
    } catch {
      /* 忽略清理失败 */
    }
    return res.status(404).json({ error: 'NOTE_NOT_FOUND', message: '便签不存在' });
  }
  const record: FileRow = {
    id: uid(),
    stored_name: req.file.filename,
    original_name: req.file.originalname,
    mime_type: req.file.mimetype,
    size: req.file.size,
    note_id: noteId,
    created_at: now(),
  };
  db.prepare(
    'INSERT INTO files (id, stored_name, original_name, mime_type, size, note_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    record.id,
    record.stored_name,
    record.original_name,
    record.mime_type,
    record.size,
    record.note_id,
    record.created_at
  );
  res.status(201).json({
    file: {
      id: record.id,
      name: record.original_name,
      mime: record.mime_type,
      size: record.size,
      url: `/api/files/${record.id}?token=${fileToken(record.id)}`,
    },
  });
});

// 附件列表：按便签筛选，供编辑器里的附件面板展示与管理。
// URL 用派生令牌而非主密钥，列表本身仍走主密钥鉴权。
app.get('/api/files', requireAuth, (req: Request, res: Response) => {
  const noteId = typeof req.query.note_id === 'string' ? req.query.note_id : '';
  const rows = (noteId
    ? db.prepare('SELECT * FROM files WHERE note_id = ? ORDER BY created_at DESC').all(noteId)
    : db.prepare('SELECT * FROM files ORDER BY created_at DESC').all()) as FileRow[];
  res.json({
    files: rows.map((row) => ({
      id: row.id,
      name: row.original_name,
      mime: row.mime_type,
      size: row.size,
      created_at: row.created_at,
      url: `/api/files/${row.id}?token=${fileToken(row.id)}`,
    })),
  });
});

// 注意：图片 <img> 无法设置 Authorization 头，因此读取接口支持 ?token= 查询参数。
// token 可以是该文件的只读令牌（新链接），也可以是主密钥（旧便签里的链接，过渡期兼容）。
app.get('/api/files/:id', (req: Request, res: Response) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  const header = req.headers.authorization;
  const secret = header?.startsWith('Bearer ') ? header.slice(7).trim() : token;
  if (!isValidSecret(secret) && !safeEqual(token, fileToken(req.params.id))) {
    return res.status(401).send('Unauthorized');
  }

  const row = db.prepare('SELECT * FROM files WHERE id = ?').get(req.params.id) as FileRow | undefined;
  if (!row) return res.status(404).send('Not Found');
  const filePath = path.join(UPLOAD_DIR, row.stored_name);
  if (!fs.existsSync(filePath)) return res.status(404).send('Not Found');

  const { contentType, inline } = fileResponseMeta(row.original_name, row.mime_type);
  res.setHeader('Content-Type', contentType);
  res.setHeader(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.original_name)}`
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // 纵深防御：即使有人上传了 HTML，同源打开也执行不了脚本
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox; form-action 'none'; base-uri 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.sendFile(filePath);
});

// 删除单个文件
app.delete('/api/files/:id', requireAuth, (req: Request, res: Response) => {
  const row = db.prepare('SELECT stored_name FROM files WHERE id = ?').get(req.params.id) as
    | { stored_name: string }
    | undefined;
  if (!row) return res.status(404).json({ error: 'NOT_FOUND' });
  try {
    fs.unlinkSync(path.join(UPLOAD_DIR, row.stored_name));
  } catch {
    /* ignore */
  }
  db.prepare('DELETE FROM files WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// 上传 / JSON 请求体超限统一转成 413，避免把含内部路径的异常堆栈打进日志
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      error: 'TOO_LARGE',
      message: `文件超过大小限制 (${Math.round(MAX_FILE_SIZE / 1024 / 1024)}MB)`,
    });
  }
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({ error: 'TOO_LARGE', message: '请求体超过大小限制' });
  }
  return next(err);
});

/* ------------------------------------------------------------------ */
/* 生产环境：托管前端静态资源                                          */
/* ------------------------------------------------------------------ */
if (fs.existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST));
  app.get('*', (_req: Request, res: Response) => {
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[jishiben] server running at http://0.0.0.0:${PORT}`);
  console.log(`[jishiben] data dir: ${UPLOAD_DIR}`);
});
