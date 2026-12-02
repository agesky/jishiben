import type { Conflict } from '../hooks/useNotes';

interface Props {
  conflict: Conflict;
  onResolve: (mode: 'mine' | 'remote') => void;
}

/** 版本冲突提示：两台设备同时修改时，不再静默丢弃本地输入，由用户选择保留哪一份 */
export function ConflictBanner({ conflict, onResolve }: Props) {
  return (
    <div className="conflict-banner" role="alert">
      <span className="conflict-text">
        这条便签（{conflict.remote.title || '无标题'}）在另一台设备上也修改过，请选择保留哪一份：
      </span>
      <div className="conflict-actions">
        <button className="btn btn-primary" onClick={() => onResolve('mine')}>
          保留我的修改
        </button>
        <button className="btn btn-ghost" onClick={() => onResolve('remote')}>
          使用云端版本
        </button>
      </div>
    </div>
  );
}
