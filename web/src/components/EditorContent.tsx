import { useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { api } from '../api';
import type { Note } from '../types';

interface Props {
  note: Note;
  preview: boolean;
  onContentChange: (content: string) => void;
}

marked.setOptions({ breaks: true, gfm: true });

/** 简易清理：去掉 script 标签和内联事件，私密单用户场景足够 */
function sanitize(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son\w+\s*=\s*'[^']*'/gi, '');
}

/** 编辑器正文：Markdown 输入 / 预览，支持粘贴、拖放上传图片 */
export function EditorContent({ note, preview, onContentChange }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const html = useMemo(() => sanitize(marked.parse(note.content || '') as string), [note.content]);

  const insertAtCursor = (text: string) => {
    const el = textareaRef.current;
    if (!el) {
      onContentChange(note.content + text);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = note.content.slice(0, start) + text + note.content.slice(end);
    onContentChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + text.length;
    });
  };

  const upload = async (file: File) => {
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      // 非图片文件也支持，作为链接插入
    }
    setUploading(true);
    setError('');
    try {
      const uploaded = await api.uploadFile(file, note.id);
      const md = file.type.startsWith('image/')
        ? `![${uploaded.name}](${uploaded.url})`
        : `[${uploaded.name}](${uploaded.url})`;
      insertAtCursor(`\n${md}\n`);
    } catch (e: any) {
      setError(e?.message || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          upload(file);
          return;
        }
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    e.preventDefault();
    Array.from(files).forEach(upload);
  };

  if (preview) {
    return (
      <div className="editor-body">
        <div className="markdown-preview" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    );
  }

  return (
    <div className="editor-body" onDrop={handleDrop} onDragOver={(e) => e.preventDefault()}>
      <textarea
        ref={textareaRef}
        className="editor-textarea"
        placeholder={'在这里随便写点什么…\n\n支持 Markdown，可直接粘贴或拖入图片。'}
        value={note.content}
        onChange={(e) => onContentChange(e.target.value)}
        onPaste={handlePaste}
        spellCheck={false}
      />
      {uploading && <div className="editor-uploading">上传中…</div>}
      {error && <div className="editor-error">{error}</div>}
    </div>
  );
}
