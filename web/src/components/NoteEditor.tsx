import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getMaxFileSize } from '../api';
import type { Note, SyncState, UploadedFile } from '../types';
import { appendRef, removeRef } from '../utils/fileRef';
import { EditorHeader } from './EditorHeader';
import { EditorContent } from './EditorContent';
import { EditorActions } from './EditorActions';
import { AttachmentList } from './AttachmentList';

interface Props {
  note: Note | null;
  sync: SyncState;
  onChange: (patch: { title?: string; content?: string }, composing?: boolean) => void;
  /** 通知上层输入法组合状态，用于暂停自动保存 */
  onComposingChange: (composing: boolean) => void;
  /** 窄屏下关闭正文、返回便签列表 */
  onClose: () => void;
}

/** 编辑器容器：组合标题、正文、附件面板、工具栏，并统一处理附件上传与管理 */
export function NoteEditor({ note, sync, onChange, onComposingChange, onClose }: Props) {
  const [preview, setPreview] = useState(false);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [notice, setNotice] = useState('');
  const noteIdRef = useRef<string>('');
  noteIdRef.current = note?.id ?? '';

  const refreshFiles = useCallback(async () => {
    const id = noteIdRef.current;
    if (!id) {
      setFiles([]);
      return;
    }
    try {
      const list = await api.listFiles(id);
      // 切换便签后忽略晚到的响应，避免列表串台
      if (noteIdRef.current === id) setFiles(list);
    } catch {
      // 列表读取失败不阻断编辑，保留上一次结果
    }
  }, []);

  useEffect(() => {
    // 切换便签时清掉上一条的临时提示与错误，避免蓝色「附件已删除」等提示串到别的便签
    setNotice('');
    setUploadError('');
    setUploading(false);
    void refreshFiles();
  }, [note?.id, refreshFiles]);

  const uploadFile = useCallback(
    async (file: File) => {
      setUploadError('');
      setNotice('');
      if (!noteIdRef.current) {
        setUploadError('请先新建一条便签');
        return;
      }
      const max = getMaxFileSize();
      if (file.size > max) {
        setUploadError(`文件超过大小限制 (${Math.round(max / 1024 / 1024)}MB)`);
        return;
      }
      setUploading(true);
      try {
        await api.uploadFile(file, noteIdRef.current);
        setNotice('已上传到附件列表，点「插入正文」可加入便签');
        await refreshFiles();
      } catch (e: any) {
        setUploadError(e?.message || '上传失败');
      } finally {
        setUploading(false);
      }
    },
    [refreshFiles]
  );

  const insertFile = useCallback(
    (file: UploadedFile) => {
      if (!note) return;
      onChange({ content: appendRef(note.content, file) });
      setNotice('已插入正文末尾');
    },
    [note, onChange]
  );

  const removeFile = useCallback(
    (file: UploadedFile) => {
      if (!note) return;
      onChange({ content: removeRef(note.content, file) });
      setNotice('已从正文移除引用，附件仍保留在列表中');
    },
    [note, onChange]
  );

  const deleteFile = useCallback(
    async (file: UploadedFile) => {
      setUploadError('');
      try {
        await api.deleteFile(file.id);
        if (note) {
          const next = removeRef(note.content, file);
          if (next !== note.content) onChange({ content: next });
        }
        await refreshFiles();
        setNotice('附件已删除');
      } catch (e: any) {
        setUploadError(e?.message || '删除失败');
      }
    },
    [note, onChange, refreshFiles]
  );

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
        uploading={uploading}
        error={uploadError}
      />
      <AttachmentList
        files={files}
        content={note.content}
        uploading={uploading}
        error={uploadError}
        notice={notice}
        onUpload={uploadFile}
        onInsert={insertFile}
        onRemove={removeFile}
        onDelete={deleteFile}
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
