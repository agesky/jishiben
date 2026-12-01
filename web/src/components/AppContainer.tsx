import { useEffect, useState } from 'react';
import { api, clearSecret, getSecret, setSecret } from '../api';
import { useNotes } from '../hooks/useNotes';
import { LockScreen } from './LockScreen';
import { AppHeader } from './AppHeader';
import { NoteList } from './NoteList';
import { NoteEditor } from './NoteEditor';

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
  const {
    notes,
    activeId,
    activeNote,
    sync,
    listLoading,
    toast,
    searchQuery,
    setSearchQuery,
    selectNote,
    updateDraft,
    newNote,
    removeNote,
    refreshList,
    setComposing,
  } = useNotes();

  return (
    <div className="app-shell">
      <AppHeader sync={sync} onNew={newNote} onLock={onLock} onDataChanged={refreshList} />
      <div className="app-body">
        <aside className="sidebar">
          <NoteList
            notes={notes}
            activeId={activeId}
            loading={listLoading}
            query={searchQuery}
            onQueryChange={setSearchQuery}
            onSelect={selectNote}
            onNew={newNote}
            onDelete={removeNote}
          />
        </aside>
        <main className="editor-area">
          <NoteEditor
            note={activeNote}
            sync={sync}
            onChange={updateDraft}
            onComposingChange={setComposing}
          />
        </main>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
