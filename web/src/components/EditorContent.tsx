import { useCallback, useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import type { Note } from '../types';

interface Props {
  note: Note;
  preview: boolean;
  onContentChange: (content: string, composing?: boolean) => void;
  onComposingChange: (composing: boolean) => void;
  /** 统一上传入口：粘贴、拖放、底部「上传附件」按钮共用同一套逻辑 */
  onUpload: (file: File) => void;
  /** 把「在光标处插入文本」注册给容器，供底部按钮上传成功后复用 */
  registerInsert: (fn: (text: string) => void) => void;
  uploading: boolean;
  error: string;
}

marked.setOptions({ breaks: true, gfm: true });

/**
 * 预览前消毒。marked 默认原样透传 HTML，也不会拦截 javascript: / data:text/html，
 * 手写正则无法覆盖未加引号的 onerror、svg onload、iframe srcdoc 等向量，必须交给 DOMPurify。
 * 同时禁用 style / form / iframe 等标签，避免内联样式注入与表单劫持。
 */
function renderMarkdown(source: string): string {
  return DOMPurify.sanitize(marked.parse(source || '') as string, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'svg', 'math', 'input', 'button'],
    FORBID_ATTR: ['style', 'srcdoc', 'formaction'],
  });
}

/** 编辑器正文：Markdown 输入 / 预览，支持粘贴、拖放上传图片 */
export function EditorContent({
  note,
  preview,
  onContentChange,
  onComposingChange,
  onUpload,
  registerInsert,
  uploading,
  error,
}: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  // 光标插入需要读最新正文，用 ref 避免注册给容器的回调捕获旧值
  const contentRef = useRef(note.content);
  contentRef.current = note.content;

  // 编辑态不做 Markdown 解析：每次按键都跑一遍解析器会拖慢输入、打乱 IME 事件时序
  const html = useMemo(
    () => (preview ? renderMarkdown(note.content) : ''),
    [note.content, preview]
  );

  const insertAtCursor = useCallback(
    (text: string) => {
      const el = textareaRef.current;
      if (!el) {
        onContentChange(contentRef.current + text, false);
        return;
      }
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = contentRef.current.slice(0, start) + text + contentRef.current.slice(end);
      onContentChange(next, false);
      requestAnimationFrame(() => {
        el.focus();
        // 组合期间改写光标位置同样会打断输入法
        if (!composingRef.current) el.selectionStart = el.selectionEnd = start + text.length;
      });
    },
    [onContentChange]
  );

  useEffect(() => {
    registerInsert(insertAtCursor);
  }, [registerInsert, insertAtCursor]);

  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          onUpload(file);
          return;
        }
      }
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    e.preventDefault();
    Array.from(files).forEach(onUpload);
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
        onChange={(e) => onContentChange(e.currentTarget.value, composingRef.current)}
        onCompositionStart={() => {
          composingRef.current = true;
          onComposingChange(true);
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          onComposingChange(false);
          // 兼容不在 compositionend 之后派发 onChange 的浏览器/输入法
          onContentChange(e.currentTarget.value, false);
        }}
        onPaste={handlePaste}
        spellCheck={false}
      />
      {uploading && <div className="editor-uploading">上传中…</div>}
      {error && <div className="editor-error">{error}</div>}
    </div>
  );
}
