export interface NoteMeta {
  id: string;
  title: string;
  excerpt: string;
  created_at: number;
  updated_at: number;
  version: number;
}

export interface Note extends NoteMeta {
  content: string;
}

export interface UploadedFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
  /** 仅列表接口返回；上传接口的即时响应没有该字段 */
  created_at?: number;
}

export type SyncState = 'idle' | 'saving' | 'saved' | 'error';

/** 构建信息：由 Vite 在打包时写入 /version.json 并注入前端 */
export interface BuildInfo {
  version: string;
  commit: string;
  buildTime: string;
  repository: string;
}
