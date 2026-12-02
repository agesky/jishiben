import { useState } from 'react';
import type { Note, SyncState } from '../types';
import { EditorHeader } from './EditorHeader';
import { EditorContent } from './EditorContent';
import { EditorActions } from './EditorActions';

interface Props {
  note: Note | null;
  sync: SyncState;
  onChange: (patch: { title?: string; content?: string }, composing?: boolean) => void;
  /** 通知上层输入法组合状态，用于暂停自动保存 */
  onComposingChange: (composing: boolean) => void;
  /** 窄屏下关闭正文、返回便签列表 */
  onClose: () => void;
}

/** 编辑器容器：组合标题、正文、工具栏 */
export function NoteEditor({ note, sync, onChange, onComposingChange, onClose }: Props) {
  const [preview, setPreview] = useState(false);

  if (!note) {
    return <div className="editor-empty">选择或新建一条便签开始记录</div>;
  }

  return (
    <div className="editor">
      <EditorHeader
        title={note.title}
        onTitleChange={(title, composing) => onChange({ title }, composing)}
        onComposingChange={onComposingChange}
        preview={preview}
        onTogglePreview={() => setPreview((p) => !p)}
        onClose={onClose}
      />
      <EditorContent
        note={note}
        preview={preview}
        onContentChange={(content, composing) => onChange({ content }, composing)}
        onComposingChange={onComposingChange}
      />
      <EditorActions note={note} sync={sync} />
    </div>
  );
}
