import { useRef } from 'react';
import type { Note, SyncState } from '../types';

interface Props {
  note: Note;
  sync: SyncState;
  /** 与粘贴/拖放共用上传逻辑：成功后附件进入列表，由用户决定是否插入正文 */
  onUpload: (file: File) => void;
  uploading: boolean;
  error: string;
}

const syncText: Record<SyncState, string> = {
  idle: '—',
  saving: '正在保存…',
  saved: '已自动保存到云端',
  error: '保存失败',
};

/** 编辑器底部工具栏：上传文件、字符统计、同步状态 */
export function EditorActions({ note, sync, onUpload, uploading, error }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // 立刻清空，保证连续选同一个文件也能触发 change
    e.target.value = '';
    if (file) onUpload(file);
  };

  return (
    <div className="editor-actions">
      <div className="actions-left">
        <input ref={fileRef} type="file" hidden onChange={onFile} />
        <button
          className="btn btn-ghost"
          disabled={uploading}
          onClick={() => fileRef.current?.click()}
        >
          {uploading ? '上传中…' : '📎 上传附件'}
        </button>
        <span className="char-count">{note.content.length} 字</span>
        {error && <span className="upload-error" role="alert">{error}</span>}
      </div>
      <div className={`sync-status sync-${sync}`}>
        <span className="sync-dot" />
        {syncText[sync]}
      </div>
    </div>
  );
}
