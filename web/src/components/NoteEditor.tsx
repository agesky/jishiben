import { useState } from 'react';
import type { Note, SyncState } from '../types';
import { EditorHeader } from './EditorHeader';
import { EditorContent } from './EditorContent';
import { EditorActions } from './EditorActions';

interface Props {
  note: Note | null;
  sync: SyncState;
  onChange: (patch: { title?: string; content?: string }) => void;
}

/** 编辑器容器：组合标题、正文、工具栏 */
export function NoteEditor({ note, sync, onChange }: Props) {
  const [preview, setPreview] = useState(false);

  if (!note) {
    return <div className="editor-empty">选择或新建一条笔记开始记录</div>;
  }

  return (
    <div className="editor">
      <EditorHeader
        title={note.title}
        onTitleChange={(title) => onChange({ title })}
        preview={preview}
        onTogglePreview={() => setPreview((p) => !p)}
      />
      <EditorContent
        note={note}
        preview={preview}
        onContentChange={(content) => onChange({ content })}
      />
      <EditorActions note={note} sync={sync} />
    </div>
  );
}
