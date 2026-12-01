import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Note, NoteMeta, SyncState } from '../types';

const SAVE_DELAY = 800; // 编辑防抖时长（毫秒）
const SEARCH_DELAY = 300; // 搜索防抖时长（毫秒）

export function useNotes() {
  const [notes, setNotes] = useState<NoteMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [sync, setSync] = useState<SyncState>('idle');
  const [listLoading, setListLoading] = useState(true);
  const [toast, setToast] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');

  const saveTimer = useRef<number | null>(null);
  const draftRef = useRef<{ title: string; content: string; version: number } | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const queryRef = useRef('');

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    queryRef.current = searchQuery;
  }, [searchQuery]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3000);
  }, []);

  /** 拉取列表：始终带上当前搜索关键字，保证定时同步、增删后结果一致 */
  const refreshList = useCallback(async () => {
    try {
      const list = await api.listNotes(queryRef.current);
      setNotes(list);
      return list;
    } catch {
      return [];
    } finally {
      setListLoading(false);
    }
  }, []);

  // 初始化：加载列表，选中第一条或新建一条
  useEffect(() => {
    (async () => {
      const list = await refreshList();
      if (list.length > 0) {
        setActiveId(list[0].id);
      } else {
        const created = await api.createNote();
        await refreshList();
        setActiveId(created.id);
      }
    })();
    // 多设备同步：定时刷新列表
    const timer = window.setInterval(refreshList, 15000);
    return () => window.clearInterval(timer);
  }, [refreshList]);

  // 关键字搜索：输入停顿后向后端查询
  useEffect(() => {
    const timer = window.setTimeout(() => {
      refreshList();
    }, SEARCH_DELAY);
    return () => window.clearTimeout(timer);
  }, [searchQuery, refreshList]);

  // 切换便签：拉取完整正文
  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    api.getNote(activeId)
      .then((note) => {
        if (cancelled) return;
        draftRef.current = { title: note.title, content: note.content, version: note.version };
        setActiveNote(note);
        setSync('saved');
      })
      .catch(() => {
        if (!cancelled) showToast('加载便签失败');
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, showToast]);

  const performSave = useCallback(
    async (force = false) => {
      const id = activeIdRef.current;
      const draft = draftRef.current;
      if (!id || !draft) return;
      setSync('saving');
      try {
        const saved = await api.updateNote(id, { ...draft, ...(force ? { force: true } : {}) });
        draftRef.current = { title: saved.title, content: saved.content, version: saved.version };
        setActiveNote((prev) => (prev ? { ...prev, ...saved } : saved));
        setSync('saved');
        refreshList();
      } catch (err: any) {
        if (err?.status === 409 && err.body?.note) {
          // 版本冲突：用服务端最新版本覆盖本地草稿，提示用户
          const remote = err.body.note as Note;
          draftRef.current = { title: remote.title, content: remote.content, version: remote.version };
          setActiveNote(remote);
          showToast('检测到其他设备修改，已同步为最新版本');
          setSync('saved');
        } else {
          setSync('error');
          showToast(err?.message || '保存失败，稍后重试');
        }
      }
    },
    [refreshList, showToast]
  );

  // 修改标题/正文：更新草稿并防抖保存
  const updateDraft = useCallback(
    (patch: Partial<{ title: string; content: string }>) => {
      const current = draftRef.current;
      if (!current) return;
      draftRef.current = { ...current, ...patch };
      setActiveNote((prev) => (prev ? { ...prev, ...patch } : prev));
      setSync('saving');
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => performSave(false), SAVE_DELAY);
    },
    [performSave]
  );

  const newNote = useCallback(async () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    await performSave(true);
    const created = await api.createNote();
    await refreshList();
    setActiveId(created.id);
  }, [performSave, refreshList]);

  const removeNote = useCallback(
    async (id: string) => {
      if (!window.confirm('确定要删除这条便签吗？此操作不可恢复。')) return;
      await api.deleteNote(id);
      showToast('已删除');
      const list = await refreshList();
      if (id === activeIdRef.current) {
        if (list.length > 0) setActiveId(list[0].id);
        else {
          const created = await api.createNote();
          await refreshList();
          setActiveId(created.id);
        }
      }
    },
    [refreshList, showToast]
  );

  return {
    notes,
    activeId,
    activeNote,
    sync,
    listLoading,
    toast,
    searchQuery,
    setSearchQuery,
    selectNote: setActiveId,
    updateDraft,
    newNote,
    removeNote,
    refreshList,
  };
}
