import { useEffect, useState } from 'react';
import { api, clearSecret, getSecret, setSecret } from '../api';
import { useNotes } from '../hooks/useNotes';
import { LockScreen } from './LockScreen';
import { AppHeader } from './AppHeader';
import { NoteList } from './NoteList';
import { NoteEditor } from './NoteEditor';
import { ConflictBanner } from './ConflictBanner';

/**
 * 应用根容器：负责认证门禁 + 整体三栏布局。
 */
export function AppContainer() {
  const [unlocked, setUnlocked] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (getSecret()) {
      api.verify().then(setUnlocked).catch(() => setUnlocked(false));
    }
    setChecking(false);

    const onUnauthorized = () => setUnlocked(false);
    window.addEventListener('cloud-notes:unauthorized', onUnauthorized);
    return () => window.removeEventListener('cloud-notes:unauthorized', onUnauthorized);
  }, []);

  const handleUnlock = (secret: string) => {
    setSecret(secret);
    setUnlocked(true);
  };

  const handleLock = () => {
    clearSecret();
    setUnlocked(false);
  };

  if (checking) {
    return <div className="app-loading">正在连接云端…</div>;
  }

  if (!unlocked) {
    return <LockScreen onUnlock={handleUnlock} />;
  }

  return <Workspace onLock={handleLock} />;
}

/** 已解锁后的工作区 */
function Workspace({ onLock }: { onLock: () => void }) {
  /** 窄屏下列表与正文二选一：默认看列表，点便签进正文，点关闭回列表。
   *  桌面端两者始终并排，data-view 不产生任何影响。 */
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');
  const {
    notes,
    activeId,
    activeNote,
    sync,
    listLoading,
    toast,
    conflict,
    resolveConflict,
    searchQuery,
    setSearchQuery,
    selectNote,
    updateDraft,
    newNote,
    removeNote,
    refreshList,
    setComposing,
  } = useNotes();

  const handleSelect = (id: string) => {
    selectNote(id);
    setMobileView('editor');
  };

  const handleNew = () => {
    setMobileView('editor');
    void newNote();
  };

  const handleCloseEditor = () => setMobileView('list');

  return (
    <div className="app-shell">
      <AppHeader sync={sync} onNew={handleNew} onLock={onLock} onDataChanged={refreshList} />
      {conflict && <ConflictBanner conflict={conflict} onResolve={resolveConflict} />}
      <div className="app-body" data-view={mobileView}>
        <aside className="sidebar">
          <NoteList
            notes={notes}
            activeId={activeId}
            loading={listLoading}
            query={searchQuery}
            onQueryChange={setSearchQuery}
            onSelect={handleSelect}
            onNew={handleNew}
            onDelete={removeNote}
          />
        </aside>
        <main className="editor-area">
          <NoteEditor
            note={activeNote}
            sync={sync}
            onChange={updateDraft}
            onComposingChange={setComposing}
            onClose={handleCloseEditor}
          />
        </main>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
