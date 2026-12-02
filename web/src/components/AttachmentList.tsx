import { useRef, useState } from 'react';
import type { UploadedFile } from '../types';
import { hasRef } from '../utils/fileRef';

interface Props {
  files: UploadedFile[];
  /** 当前正文，用于判断某个附件是否已被引用 */
  content: string;
  uploading: boolean;
  error: string;
  notice: string;
  onUpload: (file: File) => void;
  /** 把引用作为独立段落追加到正文末尾 */
  onInsert: (file: UploadedFile) => void;
  /** 从正文移除该附件的引用，但保留文件本身 */
  onRemove: (file: UploadedFile) => void;
  /** 连同文件一起删除 */
  onDelete: (file: UploadedFile) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** SVG 可能携带脚本，不做缩略图，统一用文件图标 */
function isImage(file: UploadedFile): boolean {
  return file.mime.startsWith('image/') && !file.mime.includes('svg');
}

/** 编辑器下方的附件面板：上传只入库，由用户决定何时把引用插入正文。
 *  这样既避免了光标落在另一个 Markdown 链接内部导致语法断裂，也便于统一管理/移除。 */
export function AttachmentList({
  files,
  content,
  uploading,
  error,
  notice,
  onUpload,
  onInsert,
  onRemove,
  onDelete,
}: Props) {
  const [open, setOpen] = useState(true);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onUpload(file);
  };

  return (
    <section className={`attachments-panel${files.length === 0 ? ' is-empty' : ''}`}>
      <div className="attachments-head">
        <button
          className="attachments-toggle"
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="attachments-caret">{open ? '▾' : '▸'}</span>
          附件 <span className="attachments-count">{files.length}</span>
        </button>
        <div className="attachments-head-right">
          {uploading && <span className="attachments-uploading">上传中…</span>}
          <input ref={fileRef} type="file" hidden onChange={onFile} />
          <button
            className="btn btn-ghost attachments-add"
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            ＋ 添加
          </button>
        </div>
      </div>

      {open && (
        <div className="attachments-body">
          {error && <p className="attachments-error" role="alert">{error}</p>}
          {notice && <p className="attachments-notice">{notice}</p>}
          {files.length === 0 ? (
            <p className="attachments-empty">还没有附件，点右上角「添加」上传。</p>
          ) : (
            <ul className="attachment-list">
              {files.map((file) => {
                const inserted = hasRef(content, file);
                const confirming = confirmId === file.id;
                return (
                  <li className="attachment-item" key={file.id}>
                    <span className="attachment-thumb">
                      {isImage(file) ? (
                        <img src={file.url} alt="" />
                      ) : (
                        <span className="attachment-file-icon">📎</span>
                      )}
                    </span>
                    <span className="attachment-info">
                      <span className="attachment-name" title={file.name}>{file.name}</span>
                      <span className="attachment-size">{formatSize(file.size)}</span>
                    </span>
                    <span className="attachment-actions">
                      <button
                        className={`attachment-btn${inserted ? ' inserted' : ''}`}
                        type="button"
                        onClick={() => (inserted ? onRemove(file) : onInsert(file))}
                      >
                        {inserted ? '取消插入' : '插入正文'}
                      </button>
                      {confirming ? (
                        <>
                          <button
                            className="attachment-btn danger"
                            type="button"
                            onClick={() => {
                              setConfirmId(null);
                              onDelete(file);
                            }}
                          >
                            确认删除
                          </button>
                          <button className="attachment-btn" type="button" onClick={() => setConfirmId(null)}>
                            取消
                          </button>
                        </>
                      ) : (
                        <button className="attachment-btn" type="button" onClick={() => setConfirmId(file.id)}>
                          删除
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
