interface Props {
  title: string;
  onTitleChange: (title: string) => void;
  preview: boolean;
  onTogglePreview: () => void;
}

/** 编辑器头部：标题输入 + 编辑/预览切换 */
export function EditorHeader({ title, onTitleChange, preview, onTogglePreview }: Props) {
  return (
    <div className="editor-header">
      <input
        className="editor-title"
        placeholder="输入标题"
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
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
