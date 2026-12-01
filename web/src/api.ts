import type { Note, NoteMeta, UploadedFile } from './types';
import type { BackupFile, ImportNote } from './utils/transfer';
import { formatLocalDateTime } from './utils/format';

const SECRET_KEY = 'cloud-notes:secret';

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

  /** 批量导入（前端已把 JSON / Markdown 统一解析成 ImportNote[]） */
  async importNotes(
    notes: ImportNote[]
  ): Promise<{ imported: number; skipped: number; overwritten: number }> {
    const res = await fetch('/api/import', {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes, mode: 'skip' }),
    });
    return handle(res);
  },
};
