import type { NoteMeta } from '../types';

interface Props {
  notes: NoteMeta[];
  activeId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

/** 左侧笔记列表 */
export function NoteList({ notes, activeId, loading, onSelect, onNew, onDelete }: Props) {
  return (
    <div className="note-list">
      <div className="note-list-head">
        <span>全部笔记 · {notes.length}</span>
        <button className="icon-btn" onClick={onNew} title="新建笔记">
          ＋
        </button>
      </div>
      <div className="note-list-scroll">
        {loading && <div className="note-list-empty">加载中…</div>}
        {!loading && notes.length === 0 && (
          <div className="note-list-empty">
            <p>还没有笔记</p>
            <button className="btn btn-primary" onClick={onNew}>
              创建第一条
            </button>
          </div>
        )}
        {notes.map((note) => (
          <div
            key={note.id}
            className={`note-item ${note.id === activeId ? 'active' : ''}`}
            onClick={() => onSelect(note.id)}
          >
            <div className="note-item-top">
              <span className="note-item-title">{note.title || '无标题'}</span>
              <button
                className="note-item-delete"
                title="删除"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(note.id);
                }}
              >
                ×
              </button>
            </div>
            <div className="note-item-excerpt">{note.excerpt || '空白笔记'}</div>
            <div className="note-item-date">{formatDate(note.updated_at)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
