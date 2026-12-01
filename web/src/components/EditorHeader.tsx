import { useRef } from 'react';

interface Props {
  title: string;
  onTitleChange: (title: string, composing?: boolean) => void;
  onComposingChange: (composing: boolean) => void;
  preview: boolean;
  onTogglePreview: () => void;
}

/** 编辑器头部：标题输入 + 编辑/预览切换 */
export function EditorHeader({
  title,
  onTitleChange,
  onComposingChange,
  preview,
  onTogglePreview,
}: Props) {
  const composingRef = useRef(false);

  return (
    <div className="editor-header">
      <input
        className="editor-title"
        placeholder="输入标题"
        value={title}
        onChange={(e) => onTitleChange(e.currentTarget.value, composingRef.current)}
        onCompositionStart={() => {
          composingRef.current = true;
          onComposingChange(true);
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          onComposingChange(false);
          // 兼容不在 compositionend 之后派发 onChange 的浏览器/输入法
          onTitleChange(e.currentTarget.value, false);
        }}
      />
      <div className="editor-header-actions">
        <button className={`tab ${!preview ? 'active' : ''}`} onClick={() => preview && onTogglePreview()}>
          编辑
        </button>
        <button className={`tab ${preview ? 'active' : ''}`} onClick={() => !preview && onTogglePreview()}>
          预览
        </button>
      </div>
    </div>
  );
}
