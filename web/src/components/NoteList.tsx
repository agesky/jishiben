import type { NoteMeta } from '../types';
import { formatUpdatedAt } from '../utils/format';

interface Props {
  notes: NoteMeta[];
  activeId: string | null;
  loading: boolean;
  query: string;
  onQueryChange: (q: string) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}

/** 左侧便签列表：顶部搜索框 + 便签条目 */
export function NoteList({
  notes,
  activeId,
  loading,
  query,
  onQueryChange,
  onSelect,
  onNew,
  onDelete,
}: Props) {
  const searching = query.trim().length > 0;

  return (
    <div className="note-list">
      <div className="note-list-head">
        <span>{searching ? `搜索结果 · ${notes.length}` : `全部便签 · ${notes.length}`}</span>
        <button className="icon-btn" onClick={onNew} title="新建便签">
          ＋
        </button>
      </div>

      <div className="note-search">
        <span className="note-search-icon" aria-hidden="true">🔍</span>
        <input
          className="note-search-input"
          type="search"
          placeholder="搜索标题或正文关键字"
          aria-label="搜索便签"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
        {query && (
          <button
            className="note-search-clear"
            type="button"
            title="清空搜索"
            aria-label="清空搜索"
            onClick={() => onQueryChange('')}
          >
            ×
          </button>
        )}
      </div>

      <div className="note-list-scroll">
        {loading && <div className="note-list-empty">加载中…</div>}
        {!loading && notes.length === 0 && (
          <div className="note-list-empty">
            <p>{searching ? '没有匹配的便签' : '还没有便签'}</p>
            {searching ? (
              <button className="btn btn-ghost" onClick={() => onQueryChange('')}>
                清空搜索
              </button>
            ) : (
              <button className="btn btn-primary" onClick={onNew}>
                创建第一条
              </button>
            )}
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
            <div className="note-item-excerpt">{note.excerpt || '空白便签'}</div>
            <div className="note-item-date">{formatUpdatedAt(note.updated_at)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
