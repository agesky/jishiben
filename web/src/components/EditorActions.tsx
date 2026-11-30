import { useRef } from 'react';
import { api } from '../api';
import type { Note, SyncState } from '../types';

interface Props {
  note: Note;
  sync: SyncState;
}

const syncText: Record<SyncState, string> = {
  idle: '—',
  saving: '正在保存…',
  saved: '已自动保存到云端',
  error: '保存失败',
};

/** 编辑器底部工具栏：上传文件、字符统计、同步状态 */
export function EditorActions({ note, sync }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await api.uploadFile(file, note.id);
      e.target.value = '';
    } catch {
      e.target.value = '';
    }
  };

  return (
    <div className="editor-actions">
      <div className="actions-left">
        <input ref={fileRef} type="file" hidden onChange={onFile} />
        <button className="btn btn-ghost" onClick={() => fileRef.current?.click()}>
          📎 上传附件
        </button>
        <span className="char-count">{note.content.length} 字</span>
      </div>
      <div className={`sync-status sync-${sync}`}>
        <span className="sync-dot" />
        {syncText[sync]}
      </div>
    </div>
  );
}
