import type { Note, NoteMeta, UploadedFile } from './types';
import type { BackupFile, ImportNote } from './utils/transfer';
import { formatLocalDateTime } from './utils/format';

const SECRET_KEY = 'cloud-notes:secret';

/** 服务端配置的单文件大小上限：verify() 时从 /api/health 取回，取不到用 20MB 兜底 */
let maxFileSize = 20 * 1024 * 1024;
export function getMaxFileSize(): number {
  return maxFileSize;
}

export function getSecret(): string | null {
  return localStorage.getItem(SECRET_KEY);
}

export function setSecret(secret: string): void {
  localStorage.setItem(SECRET_KEY, secret);
}

export function clearSecret(): void {
  localStorage.removeItem(SECRET_KEY);
}

function authHeaders(): Record<string, string> {
  const secret = getSecret();
  return secret ? { Authorization: `Bearer ${secret}` } : {};
}

/** 从 Content-Disposition 里取出上传时的原始文件名 */
function filenameFromDisposition(value: string | null): string {
  if (!value) return '';
  const match = /filename\*=UTF-8''([^;]+)/i.exec(value) || /filename="?([^";]+)"?/i.exec(value);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1].trim());
  } catch {
    return match[1].trim();
  }
}

async function handle(res: Response): Promise<any> {
  if (res.status === 401) {
    clearSecret();
    window.dispatchEvent(new CustomEvent('cloud-notes:unauthorized'));
    throw new Error('访问密钥已失效');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(body.message || `请求失败 (${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

export const api = {
  async verify(): Promise<boolean> {
    const res = await fetch('/api/health', { headers: authHeaders() });
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      if (typeof body?.maxFileSize === 'number' && body.maxFileSize > 0) {
        maxFileSize = body.maxFileSize;
      }
    }
    return res.ok;
  },

  /** 列表：传入关键字时由后端按标题 + 全文检索 */
  async listNotes(query?: string): Promise<NoteMeta[]> {
    const q = query?.trim();
    const url = q ? `/api/notes?q=${encodeURIComponent(q)}` : '/api/notes';
    const res = await fetch(url, { headers: authHeaders() });
    const body = await handle(res);
    return body.notes;
  },

  /** 导出专用：一次取回全部便签正文，避免逐条 getNote 的 N+1 请求 */
  async listNotesFull(): Promise<Note[]> {
    const res = await fetch('/api/notes?full=1', { headers: authHeaders() });
    const body = await handle(res);
    return body.notes;
  },

  async getNote(id: string): Promise<Note> {
    const res = await fetch(`/api/notes/${encodeURIComponent(id)}`, { headers: authHeaders() });
    const body = await handle(res);
    return body.note;
  },

  /** 新建便签：标题默认为当前日期时间，之后可手动修改 */
  async createNote(): Promise<Note> {
    const res = await fetch('/api/notes', {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: formatLocalDateTime(), content: '' }),
    });
    const body = await handle(res);
    return body.note;
  },

  async updateNote(
    id: string,
    payload: { title: string; content: string; version: number; force?: boolean }
  ): Promise<Note> {
    const res = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await handle(res);
    return body.note;
  },

  async deleteNote(id: string): Promise<void> {
    const res = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    await handle(res);
  },

  async uploadFile(file: File, noteId?: string): Promise<UploadedFile> {
    const form = new FormData();
    form.append('file', file);
    if (noteId) form.append('note_id', noteId);
    const res = await fetch('/api/files', {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    });
    const body = await handle(res);
    return body.file;
  },

  /** 某条便签下的附件列表，URL 使用派生令牌 */
  async listFiles(noteId: string): Promise<UploadedFile[]> {
    const res = await fetch(`/api/files?note_id=${encodeURIComponent(noteId)}`, { headers: authHeaders() });
    const body = await handle(res);
    return body.files;
  },

  async deleteFile(id: string): Promise<void> {
    const res = await fetch(`/api/files/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    await handle(res);
  },

  /** 导出时把附件读取成自包含的 data URI；读取失败返回 null，不阻断整份备份 */
  async fileAsDataUri(url: string): Promise<BackupFile | null> {
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) return null;
    const blob = await res.blob();
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('读取附件失败'));
      reader.readAsDataURL(blob);
    });
    return {
      name: filenameFromDisposition(res.headers.get('Content-Disposition')) || url.split('/').pop() || 'attachment',
      mime: (res.headers.get('Content-Type') || 'application/octet-stream').split(';')[0],
      size: blob.size,
      data,
    };
  },

  /** 批量导入：分批提交，单批控制在 Workers 版 D1 子请求上限内；失败时告知已成功导入的条数 */
  async importNotes(
    notes: ImportNote[]
  ): Promise<{ imported: number; skipped: number; overwritten: number }> {
    // 与 Workers 版单次导入的 D1 批大小（50）一致，失败时已成功条数才不会少算
    const BATCH = 50;
    const total = { imported: 0, skipped: 0, overwritten: 0 };
    for (let i = 0; i < notes.length; i += BATCH) {
      const chunk = notes.slice(i, i + BATCH);
      let part: any;
      try {
        const res = await fetch('/api/import', {
          method: 'POST',
          headers: { ...authHeaders(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ notes: chunk, mode: 'skip' }),
        });
        part = await handle(res);
      } catch (e: any) {
        const err: any = new Error(
          `${e?.message || '导入失败'}（已有 ${total.imported} 条成功导入，可去掉这部分后重试剩余数据）`
        );
        throw err;
      }
      total.imported += part.imported ?? 0;
      total.skipped += part.skipped ?? 0;
      total.overwritten += part.overwritten ?? 0;
    }
    return total;
  },
};
