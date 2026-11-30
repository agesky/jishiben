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
}

export type SyncState = 'idle' | 'saving' | 'saved' | 'error';
