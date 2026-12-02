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
  const activeNoteRef = useRef<Note | null>(null);
  const notesRef = useRef<NoteMeta[]>([]);
  const queryRef = useRef('');
  /** 输入法（IME）是否正在组合：组合期间禁止保存与服务端回写，避免打断拼音输入 */
  const composingRef = useRef(false);
  /** 是否有未保存的本地草稿：没有时不发无谓的强制保存请求 */
  const dirtyRef = useRef(false);
  const searchReady = useRef(false);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    activeNoteRef.current = activeNote;
  }, [activeNote]);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    queryRef.current = searchQuery;
  }, [searchQuery]);

  const showToast = useCallback((msg: string) => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = window.setTimeout(() => setToast(''), 3000);
  }, []);

  /** 拉取列表：始终带上当前搜索关键字，保证定时同步、增删后结果一致 */
  const refreshList = useCallback(async () => {
    try {
      const list = await api.listNotes(queryRef.current);
      setNotes(list);
      notesRef.current = list;
      return list;
    } catch {
      // 失败时保留当前列表，避免把界面清空
      return notesRef.current;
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
        void refreshList();
        activeNoteRef.current = created;
        draftRef.current = { title: created.title, content: created.content, version: created.version };
        setActiveNote(created);
        setActiveId(created.id);
        setSync('saved');
      }
    })();
    // 多设备同步：定时刷新列表
    const timer = window.setInterval(refreshList, 15000);
    return () => window.clearInterval(timer);
  }, [refreshList]);

  // 关键字搜索：输入停顿后向后端查询（首次挂载由初始化负责，不重复请求）
  useEffect(() => {
    if (!searchReady.current) {
      searchReady.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void refreshList();
    }, SEARCH_DELAY);
    return () => window.clearTimeout(timer);
  }, [searchQuery, refreshList]);

  // 切换便签：拉取完整正文。刚创建 / 已加载过的便签直接用内存里的内容
  useEffect(() => {
    if (!activeId) return;
    if (activeNoteRef.current?.id === activeId) return;
    let cancelled = false;
    api.getNote(activeId)
      .then((note) => {
        if (cancelled || activeIdRef.current !== activeId) return;
        draftRef.current = { title: note.title, content: note.content, version: note.version };
        activeNoteRef.current = note;
        dirtyRef.current = false;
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
        // 同时校验仍停留在这条便签，避免晚到的响应污染已切换的新便签。
        if (activeIdRef.current === id) {
          if (draftRef.current) {
            draftRef.current = { ...draftRef.current, version: saved.version };
            dirtyRef.current = false;
          }
          setActiveNote((prev) =>
            prev && prev.id === id ? { ...prev, updated_at: saved.updated_at, version: saved.version } : prev
          );
          setSync('saved');
        }
        void refreshList();
      } catch (err: any) {
        if (activeIdRef.current !== id) return; // 已切走，忽略这条便签的失败
        if (err?.status === 409 && err.body?.note) {
          if (composingRef.current) {
            // 组合中不能用远端内容覆盖 DOM，等这次输入结束后由下一次保存处理
            showToast('检测到其他设备修改，输入结束后会重新保存');
            setSync('error');
            return;
          }
          const remote = err.body.note as Note;
          draftRef.current = { title: remote.title, content: remote.content, version: remote.version };
          activeNoteRef.current = remote;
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
      dirtyRef.current = true;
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

  /** 选中便签：切走前把未保存的草稿按原 id 立即发出，避免落到新便签上 */
  const selectNote = useCallback(
    (id: string) => {
      if (id === activeIdRef.current) return;
      if (dirtyRef.current) {
        if (saveTimer.current) {
          window.clearTimeout(saveTimer.current);
          saveTimer.current = null;
        }
        void performSave(true);
      }
      draftRef.current = null;
      activeIdRef.current = id;
      setActiveId(id);
    },
    [performSave]
  );

  /** 新建便签：保存旧草稿与创建并行，创建结果直接填入编辑器，列表刷新放后台 */
  const newNote = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = dirtyRef.current ? performSave(true) : Promise.resolve();
    try {
      const [, created] = await Promise.all([pending, api.createNote()]);
      activeNoteRef.current = created;
      draftRef.current = { title: created.title, content: created.content, version: created.version };
      dirtyRef.current = false;
      activeIdRef.current = created.id;
      setActiveNote(created);
      setActiveId(created.id);
      setSync('saved');
      void refreshList();
    } catch (err: any) {
      setSync('error');
      showToast(err?.message || '新建失败，请重试');
    }
  }, [performSave, refreshList, showToast]);

  /** 删除便签：立即从列表移除并反馈，网络请求与列表校准放后台，失败回滚 */
  const removeNote = useCallback(
    async (id: string) => {
      if (!window.confirm('确定要删除这条便签吗？此操作不可恢复。')) return;
      const previous = notesRef.current;
      const next = previous.filter((n) => n.id !== id);
      notesRef.current = next;
      setNotes(next);
      showToast('已删除');

      if (id === activeIdRef.current) {
        draftRef.current = null;
        dirtyRef.current = false;
        activeNoteRef.current = null;
        setActiveNote(null);
        if (next.length > 0) {
          activeIdRef.current = next[0].id;
          setActiveId(next[0].id);
        } else {
          // 列表清空后自动补一条，保持始终有可编辑的便签
          api.createNote()
            .then((created) => {
              activeNoteRef.current = created;
              draftRef.current = { title: created.title, content: created.content, version: created.version };
              activeIdRef.current = created.id;
              setActiveNote(created);
              setActiveId(created.id);
              setSync('saved');
              void refreshList();
            })
            .catch(() => showToast('新建便签失败，请重试'));
        }
      }

      try {
        await api.deleteNote(id);
        void refreshList();
      } catch {
        notesRef.current = previous;
        setNotes(previous);
        showToast('删除失败，已恢复');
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
    selectNote,
    updateDraft,
    setComposing,
    newNote,
    removeNote,
    refreshList,
  };
}
