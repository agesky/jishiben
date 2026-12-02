interface Props {
  /** 关闭正文，返回便签列表 */
  onClose: () => void;
}

/** 编辑器头部的返回按钮：仅窄屏显示（CSS 控制），桌面端隐藏 */
export function EditorClose({ onClose }: Props) {
  return (
    <button
      className="editor-close"
      onClick={onClose}
      aria-label="返回便签列表"
      title="返回便签列表"
    >
      <span className="editor-close-icon" aria-hidden="true">‹</span>
      <span>列表</span>
    </button>
  );
}
