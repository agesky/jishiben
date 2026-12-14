import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { PROJECT_REPOSITORY } from '../constants';
import {
  inlineAttachments,
  parseBackup,
  stripFileTokens,
  toBackup,
  toMarkdown,
  type Backup,
} from '../utils/transfer';

interface Props {
  /** 导入完成后刷新便签列表 */
  onChanged: () => void;
}

/** 顶部栏的数据操作区：导出备份、导入备份（跨部署迁移也走这里） */
export function DataMenu({ onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [includeFiles, setIncludeFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!panelRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const download = (text: string, filename: string, mime: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportAs = async (format: 'json' | 'markdown') => {
    setBusy(true);
    setMessage('');
    try {
      // 一次取回全文，避免逐条 getNote 的 N+1 请求
      const notes = await api.listNotesFull();
      let backup: Backup = toBackup(notes, __BUILD_INFO__.version, PROJECT_REPOSITORY);
      let failed = 0;
      if (includeFiles) {
        const inlined = await inlineAttachments(backup, api.fileAsDataUri);
        backup = inlined.backup;
        failed = inlined.failed;
      }
      // 无论是否内嵌附件，导出文件里都不允许出现带访问凭证的链接
      backup = stripFileTokens(backup);
      const text = format === 'json' ? JSON.stringify(backup, null, 2) : toMarkdown(backup);
      const ext = format === 'json' ? 'json' : 'md';
      const mime = format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8';
      download(text, `jishiben-backup-${new Date().toISOString().slice(0, 10)}.${ext}`, mime);
      const label = format === 'json' ? 'JSON' : 'Markdown';
      setMessage(
        `已导出 ${backup.notes.length} 条便签（${label}）` +
          (failed ? `；${failed} 个附件未能内嵌，相关链接已去除访问凭证` : '')
      );
    } catch (err: any) {
      setMessage(`导出失败：${err?.message || '请重试'}`);
    } finally {
      setBusy(false);
    }
  };

  const importFrom = async (file: File) => {
    setBusy(true);
    setMessage('');
    try {
      // 与服务端 50MB 请求体上限一致，避免超大文件先被读进内存导致标签页卡死
      if (file.size > 50 * 1024 * 1024) {
        setMessage('文件超过 50MB，请拆分后再导入');
        return;
      }
      const notes = parseBackup(await file.text());
      if (!notes.length) {
        setMessage('文件里没有可导入的便签');
        return;
      }
      const result = await api.importNotes(notes);
      setMessage(`导入完成：新增 ${result.imported} 条，跳过已存在 ${result.skipped} 条`);
      onChanged();
    } catch (err: any) {
      setMessage(`导入失败：${err?.message || '格式无法识别'}`);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="data-menu" ref={panelRef}>
      <button className="btn btn-ghost" disabled={busy} onClick={() => setOpen((v) => !v)}>
        数据
      </button>
      {open && (
        <div className="data-panel">
          <div className="data-panel-title">备份 / 迁移</div>
          <label className="data-option">
            <input
              type="checkbox"
              checked={includeFiles}
              onChange={(e) => setIncludeFiles(e.target.checked)}
            />
            包含图片与附件（内嵌为 data URI）
          </label>
          <div className="data-panel-actions">
            <button className="btn btn-ghost" disabled={busy} onClick={() => exportAs('json')}>
              导出 JSON
            </button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => exportAs('markdown')}>
              导出 Markdown
            </button>
          </div>
          <div className="data-panel-divider" />
          <button className="btn btn-ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
            导入备份…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.md,.markdown,.txt,application/json,text/markdown,text/plain"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) importFrom(file);
            }}
          />
          <p className="data-hint">
            支持本项目导出的 JSON / Markdown，也能导入其他 app 的 Markdown 或含 title / content 的 JSON。已存在的便签默认跳过。
          </p>
          {message && <p className="data-message">{message}</p>}
          <div className="data-panel-divider" />
          <a
            className="project-link"
            href={PROJECT_REPOSITORY}
            target="_blank"
            rel="noopener noreferrer"
          >
            在 GitHub 上查看项目 ↗
          </a>
        </div>
      )}
    </div>
  );
}
