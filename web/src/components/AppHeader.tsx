import type { SyncState } from '../types';
import { DataMenu } from './DataMenu';
import { VersionBadge } from './VersionBadge';

interface Props {
  sync: SyncState;
  onNew: () => void;
  onLock: () => void;
  onDataChanged: () => void;
}

const syncLabel: Record<SyncState, string> = {
  idle: '准备就绪',
  saving: '保存中…',
  saved: '已同步',
  error: '同步失败',
};

/** 顶部栏 */
export function AppHeader({ sync, onNew, onLock, onDataChanged }: Props) {
  return (
    <header className="app-header">
      <div className="header-brand">
        <img className="brand-icon" src="/logo.svg" alt="" />
        <span className="brand-name">云便签</span>
        <VersionBadge />
      </div>
      <div className="header-actions">
        <span className={`sync-badge sync-${sync}`}>
          <span className="sync-dot" />
          {syncLabel[sync]}
        </span>
        <button className="btn btn-primary" onClick={onNew} title="新建便签" aria-label="新建便签">
          <span className="label-full">＋ 新建便签</span>
          <span className="label-compact">＋ 新建</span>
        </button>
        <DataMenu onChanged={onDataChanged} />
        <button className="btn btn-ghost" onClick={onLock} title="锁定">
          锁定
        </button>
      </div>
    </header>
  );
}
