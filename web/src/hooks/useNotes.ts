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
  /** 输入法（IME）是否正在组合：组合期间禁止保存与服务端回写，避免打断拼音输入 */
  const composingRef = useRef(false);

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
      // 组合未结束时绝不保存：此时发出去的是拼音串，且服务端回写会打断输入
      if (composingRef.current && !force) return;
      const id = activeIdRef.current;
      const draft = draftRef.current;
      if (!id || !draft) return;
      setSync('saving');
      try {
        const saved = await api.updateNote(id, { ...draft, ...(force ? { force: true } : {}) });
        // 只同步服务端的版本号与时间，绝不把返回的 title/content 写回本地：
        // 网络往返期间用户通常还在继续输入，写回旧内容会覆盖新输入、打断 IME 组合。
        if (draftRef.current) {
          draftRef.current = { ...draftRef.current, version: saved.version };
        }
        setActiveNote((prev) =>
          prev ? { ...prev, updated_at: saved.updated_at, version: saved.version } : prev
        );
        setSync('saved');
        refreshList();
      } catch (err: any) {
        if (err?.status === 409 && err.body?.note) {
          if (composingRef.current) {
            // 组合中不能用远端内容覆盖 DOM，等这次输入结束后由下一次保存处理
            showToast('检测到其他设备修改，输入结束后会重新保存');
            setSync('error');
            return;
          }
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

  /** 输入法组合开始 / 结束：开始时撤销上一段输入遗留的待保存任务 */
  const setComposing = useCallback((composing: boolean) => {
    composingRef.current = composing;
    if (composing && saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  }, []);

  // 修改标题/正文：更新草稿并防抖保存。
  // composing=true 时仍同步 state（受控值必须与 DOM 一致，否则 React 会重写 textarea.value 打断组合），
  // 但不排保存任务；组合结束后由最后一次 onChange 排一次保存。
  const updateDraft = useCallback(
    (patch: Partial<{ title: string; content: string }>, composing = false) => {
      const current = draftRef.current;
      if (!current) return;
      draftRef.current = { ...current, ...patch };
      setActiveNote((prev) => (prev ? { ...prev, ...patch } : prev));
      setSync('saving');
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      if (composing) {
        saveTimer.current = null;
        return;
      }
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
    setComposing,
    newNote,
    removeNote,
    refreshList,
  };
}
