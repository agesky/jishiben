import { useCallback, useRef, useState } from 'react';
import { api, getMaxFileSize } from '../api';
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

/** 文件名里可能有 ] ( ) 等字符，插入 Markdown 前转义，避免链接被截断 */
function escapeLabel(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/([[\]()])/g, '\\$1');
}

/** 编辑器容器：组合标题、正文、工具栏，并统一处理附件上传 */
export function NoteEditor({ note, sync, onChange, onComposingChange, onClose }: Props) {
  const [preview, setPreview] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  /** EditorContent 注册的光标插入函数，底部按钮上传成功后复用 */
  const insertRef = useRef<(text: string) => void>(() => {});
  const noteIdRef = useRef<string>('');
  noteIdRef.current = note?.id ?? '';

  const registerInsert = useCallback((fn: (text: string) => void) => {
    insertRef.current = fn;
  }, []);

  const uploadFile = useCallback(async (file: File) => {
    setUploadError('');
    const max = getMaxFileSize();
    if (file.size > max) {
      setUploadError(`文件超过大小限制 (${Math.round(max / 1024 / 1024)}MB)`);
      return;
    }
    setUploading(true);
    try {
      const uploaded = await api.uploadFile(file, noteIdRef.current || undefined);
      const name = escapeLabel(uploaded.name);
      const md = uploaded.mime.startsWith('image/')
        ? `![${name}](${uploaded.url})`
        : `[${name}](${uploaded.url})`;
      insertRef.current(`\n${md}\n`);
    } catch (e: any) {
      setUploadError(e?.message || '上传失败');
    } finally {
      setUploading(false);
    }
  }, []);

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
        onUpload={uploadFile}
        registerInsert={registerInsert}
        uploading={uploading}
        error={uploadError}
      />
      <EditorActions
        note={note}
        sync={sync}
        onUpload={uploadFile}
        uploading={uploading}
        error={uploadError}
      />
    </div>
  );
}
