import type { Note } from '../types';

/**
 * 云便签备份格式 v1
 *
 * 设计原则（方便导入别的项目 / app）：
 *  - 时间统一用 ISO 8601 字符串，不用内部毫秒时间戳；
 *  - 正文字段 content 就是 Markdown 原文，不做任何私有转义；
 *  - 附件用 RFC 2397 data URI 内嵌，文件自包含、不依赖原实例；
 *  - 字段名语义直白（title / content / created_at ...），任何脚本都能直接读。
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

/** 把正文里的附件链接替换成 data URI，让导出文件自包含、可离线导入其他 app。 */
export async function inlineAttachments(
  backup: Backup,
  load: (url: string) => Promise<BackupFile | null>
): Promise<Backup> {
  const cache = new Map<string, BackupFile | null>();
  const notes = await Promise.all(
    backup.notes.map(async (note) => {
      const urls = Array.from(new Set(note.content.match(fileUrl()) ?? []));
      if (!urls.length) return note;
      let content = note.content;
      const files: BackupFile[] = [];
      for (const url of urls) {
        if (!cache.has(url)) cache.set(url, await load(url));
        const file = cache.get(url);
        if (!file) continue;
        content = content.split(url).join(file.data);
        files.push(file);
      }
      return files.length ? { ...note, content, files } : note;
    })
  );
  return { ...backup, notes };
}

/** 导出为通用 Markdown 单文件：标准 YAML front matter + 每条便签一个 # 标题块。
 *  元数据放在 HTML 注释里，普通 Markdown 编辑器会忽略它但信息不丢失。 */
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
    const json = JSON.stringify(meta).replace(/\s+/g, ' ');
    return `<!-- jishiben:note ${json} -->\n\n# ${note.title || '无标题'}\n\n${note.content.trimEnd()}\n`;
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

function parseMarkdown(text: string): ImportNote[] {
  // 剥掉 YAML front matter，避免它被当成一条便签
  const body = text.replace(/^\uFEFF?---\s*\n[\s\S]*?\n---\s*\n?/, '');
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

  // 通用 Markdown（从别的项目 / app 导出）：按水平分隔线切块，每块首个标题作为便签名
  const chunks = body
    .split(/^\s*---+\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);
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
