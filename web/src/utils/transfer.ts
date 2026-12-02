import type { Note } from '../types';

/**
 * 云便签备份格式 v1
 *
 * 设计原则（方便导入别的项目 / app）：
 *  - 时间统一用 ISO 8601 字符串，不用内部毫秒时间戳；
 *  - 正文字段 content 就是 Markdown 原文，不做任何私有转义；
 *  - 附件用 RFC 2397 data URI 内嵌，文件自包含、不依赖原实例；
 *  - 字段名语义直白（title / content / created_at ...），任何脚本都能直接读；
 *  - 导出的文件绝不包含访问凭证（附件 URL 的 token 一律剥离）。
 */
export interface BackupFile {
  name: string;
  mime: string;
  size: number;
  /** data URI，例如 data:image/png;base64,.... */
  data: string;
}

export interface BackupNote {
  id?: string;
  title: string;
  content: string;
  created_at?: string;
  updated_at?: string;
  version?: number;
  files?: BackupFile[];
}

export interface Backup {
  format: 'jishiben-notes';
  version: 1;
  exported_at: string;
  generator: { name: string; version: string; repository: string };
  notes: BackupNote[];
}

/** 提交给后端 /api/import 的统一结构（时间还原成毫秒） */
export interface ImportNote {
  id?: string;
  title: string;
  content: string;
  created_at: number;
  updated_at: number;
  version: number;
}

export interface InlineResult {
  backup: Backup;
  /** 读取失败的附件数量（其凭证已从正文中移除） */
  failed: number;
}

const NOTE_MARKER = /<!--\s*jishiben:note\s+(\{[\s\S]*?\})\s*-->/g;

/** Markdown 正文中上传附件的引用形式：/api/files/<id>?token=... */
const fileUrl = () => /\/api\/files\/[A-Za-z0-9._-]+(?:\?[^\s)"']*)?/g;

const toIso = (ms: number): string => {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

export function toBackup(notes: Note[], appVersion: string, repository: string): Backup {
  return {
    format: 'jishiben-notes',
    version: 1,
    exported_at: new Date().toISOString(),
    generator: { name: '云便签', version: appVersion, repository },
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      created_at: toIso(n.created_at),
      updated_at: toIso(n.updated_at),
      version: n.version,
    })),
  };
}

/** 剥离正文里所有附件 URL 的查询串（token）。导出文件绝不携带访问凭证。 */
export function stripFileTokens(backup: Backup): Backup {
  return {
    ...backup,
    notes: backup.notes.map((note) => ({
      ...note,
      content: note.content.replace(fileUrl(), (url) => url.split('?')[0]),
    })),
  };
}

/** 把正文里的附件链接替换成 data URI，让导出文件自包含、可离线导入其他 app。
 *  单个附件读取失败时也要把带凭证的 URL 换成不含 token 的路径，避免密钥随备份外泄。 */
export async function inlineAttachments(
  backup: Backup,
  load: (url: string) => Promise<BackupFile | null>
): Promise<InlineResult> {
  const cache = new Map<string, BackupFile | null>();
  let failed = 0;
  const notes = await Promise.all(
    backup.notes.map(async (note) => {
      const urls = Array.from(new Set(note.content.match(fileUrl()) ?? []));
      if (!urls.length) return note;
      let content = note.content;
      const files: BackupFile[] = [];
      for (const url of urls) {
        if (!cache.has(url)) cache.set(url, await load(url));
        const file = cache.get(url);
        if (file) {
          content = content.split(url).join(file.data);
          files.push(file);
        } else {
          content = content.split(url).join(url.split('?')[0]);
          failed++;
        }
      }
      return files.length ? { ...note, content, files } : { ...note, content };
    })
  );
  return { backup: { ...backup, notes }, failed };
}

/** 导出为通用 Markdown 单文件：标准 YAML front matter + 每条便签一个 # 标题块。
 *  元数据放在 HTML 注释里，普通 Markdown 编辑器会忽略它但信息不丢失。
 *  meta 中的 > 编码成 \u003e，避免标题里的 "-->"" 提前闭合 HTML 注释。 */
export function toMarkdown(backup: Backup): string {
  const head = [
    '---',
    `generator: ${backup.generator.name}`,
    `exported_at: ${backup.exported_at}`,
    'format: jishiben-markdown',
    '---',
    '',
  ].join('\n');
  const blocks = backup.notes.map((note) => {
    const meta = {
      id: note.id,
      title: note.title,
      created_at: note.created_at,
      updated_at: note.updated_at,
      version: note.version,
    };
    // 不再压缩空白：标题里的连续空格原样保留；JSON.stringify 已把换行转义成 \n
    const json = JSON.stringify(meta).replace(/>/g, '\\u003e');
    // 标题行只做显示用，换行折成空格；真实标题以 meta 为准，往返无损
    const heading = (note.title || '无标题').replace(/\s*\r?\n\s*/g, ' ');
    return `<!-- jishiben:note ${json} -->\n\n# ${heading}\n\n${note.content.trimEnd()}\n`;
  });
  return head + blocks.join('\n---\n\n');
}

/** 解析：自动识别 JSON 与 Markdown；对第三方 app 的常见字段别名也兼容。 */
export function parseBackup(text: string): ImportNote[] {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw new Error('文件是空的');
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: any;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('不是合法的 JSON');
    }
    const raw = Array.isArray(parsed) ? parsed : parsed?.notes;
    if (!Array.isArray(raw)) throw new Error('JSON 中没有 notes 数组');
    return raw.map(normalizeNote).filter((n) => n.title || n.content);
  }
  return parseMarkdown(text);
}

function normalizeNote(raw: any, index: number): ImportNote {
  if (typeof raw === 'string') {
    const t = Date.now();
    return { title: `导入便签 ${index + 1}`, content: raw, created_at: t, updated_at: t, version: 1 };
  }
  const source = raw && typeof raw === 'object' ? raw : {};
  const title =
    typeof source.title === 'string'
      ? source.title
      : typeof source.name === 'string'
        ? source.name
        : '';
  const content =
    typeof source.content === 'string'
      ? source.content
      : typeof source.body === 'string'
        ? source.body
        : typeof source.text === 'string'
          ? source.text
          : '';
  const toMs = (value: any, fallback: number): number => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
  };
  const t = Date.now();
  const version = Number(source.version);
  return {
    id: typeof source.id === 'string' && source.id ? source.id : undefined,
    title,
    content,
    created_at: toMs(source.created_at ?? source.createdAt, t),
    updated_at: toMs(source.updated_at ?? source.updatedAt, t),
    version: Number.isFinite(version) && version > 0 ? Math.floor(version) : 1,
  };
}

/** 只在开头确实是 YAML front matter（含 key: value 行）时剥离，
 *  避免把以 --- 开头的正文当成元数据吃掉。 */
function stripFrontMatter(text: string): string {
  const plain = text.replace(/^\uFEFF/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(plain);
  if (match && /^[A-Za-z_][\w-]*\s*:/m.test(match[1])) {
    return plain.slice(match[0].length);
  }
  return plain;
}

function parseMarkdown(text: string): ImportNote[] {
  const body = stripFrontMatter(text);
  const markers = Array.from(body.matchAll(NOTE_MARKER));

  if (markers.length) {
    return markers
      .map((match, i) => {
        const start = (match.index ?? 0) + match[0].length;
        const end = i + 1 < markers.length ? (markers[i + 1].index ?? body.length) : body.length;
        let chunk = body
          .slice(start, end)
          .replace(/^\s*\n/, '')
          .replace(/\n---\s*$/, '')
          .trim();
        let meta: any = {};
        try {
          meta = JSON.parse(match[1]);
        } catch {
          meta = {};
        }
        const heading = chunk.match(/^#\s+([^\n]*)\n?/);
        if (heading) chunk = chunk.slice(heading[0].length);
        return normalizeNote(
          {
            id: meta.id,
            title: meta.title ?? heading?.[1] ?? '',
            content: chunk.trim(),
            created_at: meta.created_at,
            updated_at: meta.updated_at,
            version: meta.version,
          },
          i
        );
      })
      .filter((n) => n.title || n.content);
  }

  // 通用 Markdown（从别的项目 / app 导出）：
  // 只有「后面紧跟标题」的水平线才当作便签分界，正文中间的水平线保留为内容。
  const parts = body.split(/^\s*---+\s*$/m);
  const chunks: string[] = [];
  for (const part of parts) {
    const piece = part.trim();
    if (!piece) continue;
    if (chunks.length === 0 || /^#{1,6}\s+\S/.test(piece)) {
      chunks.push(piece);
    } else {
      chunks[chunks.length - 1] += '\n\n---\n\n' + piece;
    }
  }
  return chunks.map((chunk, i) => {
    const heading = chunk.match(/^#{1,6}\s+([^\n]*)\n?/);
    return normalizeNote(
      {
        title: heading?.[1]?.trim() || `导入便签 ${i + 1}`,
        content: heading ? chunk.slice(heading[0].length).trim() : chunk,
      },
      i
    );
  });
}
