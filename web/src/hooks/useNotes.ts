import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Note, NoteMeta, SyncState } from '../types';

const SAVE_DELAY = 800; // 编辑防抖时长（毫秒）
const SEARCH_DELAY = 300; // 搜索防抖时长（毫秒）

export interface Draft {
  title: string;
  content: string;
  version: number;
}

/** 同一条便签在两台设备同时修改时，保留本地与云端两份内容，交由用户选择 */
export interface Conflict {
  noteId: string;
  local: Draft;
  remote: Note;
}

export function useNotes() {
  const [notes, setNotes] = useState<NoteMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeNote, setActiveNote] = useState<Note | null>(null);
  const [sync, setSync] = useState<SyncState>('idle');
  const [listLoading, setListLoading] = useState(true);
  const [toast, setToast] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [conflict, setConflict] = useState<Conflict | null>(null);

  const saveTimer = useRef<number | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const activeNoteRef = useRef<Note | null>(null);
  const notesRef = useRef<NoteMeta[]>([]);
  const queryRef = useRef('');
  /** 输入法（IME）是否正在组合：组合期间禁止保存与服务端回写，避免打断拼音输入 */
  const composingRef = useRef(false);
  /** 是否有未保存的本地草稿：没有时不发无谓的保存请求 */
  const dirtyRef = useRef(false);
  const searchReady = useRef(false);
  const toastTimer = useRef<number | null>(null);
  /** 已切走的便签若发生版本冲突，暂存起来，下次打开时再让用户选择 */
  const pendingConflicts = useRef<Map<string, Conflict>>(new Map());
  /** 切走时按便签 id 隔离的「未确认保存」草稿快照：保存成功后清除，失败后保留以便切回重试。
   *  seq 用于区分同一便签的多次保存，避免晚到的旧响应覆盖用户更新的草稿。 */
  const pendingDrafts = useRef<Map<string, { draft: Draft; seq: number }>>(new Map());
  const saveSeq = useRef<Map<string, number>>(new Map());
  const nextSeq = useCallback((id: string): number => {
    const n = (saveSeq.current.get(id) ?? 0) + 1;
    saveSeq.current.set(id, n);
    return n;
  }, []);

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
        const pending = pendingDrafts.current.get(activeId);
        // 上次切走时保存失败：优先恢复本地草稿（不与云端静默合并），并自动重试保存
        if (pending) {
          const restored: Note = { ...note, ...pending.draft };
          draftRef.current = { ...pending.draft };
          activeNoteRef.current = restored;
          dirtyRef.current = true;
          setActiveNote(restored);
          setSync('saving');
          void performSaveRef.current({ snapshot: { id: activeId, draft: pending.draft, seq: pending.seq } });
          return;
        }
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

  /** performSave 的最新引用，供定义在它之前的「切换便签」effect 调用 */
  const performSaveRef = useRef<
    (options?: { force?: boolean; flush?: boolean; snapshot?: { id: string; draft: Draft; seq: number } }) => Promise<void>
  >(async () => {});

  /**
   * 保存草稿。
   * - force：用户显式选择「保留我的修改」时才使用，绕过版本检查；
   * - flush：切换便签 / 新建时调用，跳过 IME 组合检查（用户已离开输入框），但仍带版本检查；
   * - snapshot：切走便签时传入该便签的草稿快照，不依赖已切换的 activeIdRef / draftRef。
   */
  const performSave = useCallback(
    async (
      options: { force?: boolean; flush?: boolean; snapshot?: { id: string; draft: Draft; seq: number } } = {}
    ) => {
      // 组合未结束时绝不保存：此时发出去的是拼音串，且服务端回写会打断输入
      if (composingRef.current && !options.flush) return;
      const id = options.snapshot?.id ?? activeIdRef.current;
      const draft = options.snapshot?.draft ?? draftRef.current;
      const seq = options.snapshot?.seq;
      const isCurrent = activeIdRef.current === id;
      if (!id || !draft) return;
      // 已切走的便签在后台保存，不改动当前便签的同步状态
      if (isCurrent) setSync('saving');
      try {
        const saved = await api.updateNote(id, { ...draft, ...(options.force ? { force: true } : {}) });
        // 仅当没有更新版本的草稿时才清理暂存，避免晚到的旧响应删掉用户新编辑的草稿
        if (seq !== undefined && pendingDrafts.current.get(id)?.seq === seq) {
          pendingDrafts.current.delete(id);
        }
        // 只同步服务端的版本号与时间，绝不把返回的 title/content 写回本地：
        // 网络往返期间用户通常还在继续输入，写回旧内容会覆盖新输入、打断 IME 组合。
        // 同时校验仍停留在这条便签，避免晚到的响应污染已切换的新便签。
        if (isCurrent) {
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
        if (err?.status === 409 && err.body?.note) {
          // 不再用远端内容静默覆盖本地输入：两份都留着，让用户决定。
          // 即使已经切走也暂存，避免本地草稿无声丢失。
          const remote = err.body.note as Note;
          const local = isCurrent && draftRef.current ? { ...draftRef.current } : { ...draft };
          const c: Conflict = { noteId: id, local, remote };
          pendingConflicts.current.set(id, c);
          // 本地内容已交给冲突横幅保管，撤掉暂存草稿，避免切走再切回反复重试旧草稿
          pendingDrafts.current.delete(id);
          if (isCurrent) {
            // 组合中不能改动 DOM，等输入结束后再展示选择条
            if (!composingRef.current) setConflict(c);
            setSync('error');
          }
          showToast('检测到其他设备修改，请选择保留哪一份');
          return;
        }
        // 切走时失败：草稿仍留在 pendingDrafts（按 id 隔离），切回该便签会自动重试
        if (!isCurrent) {
          showToast('上一条便签未保存，已暂存，切回后可重试');
          return;
        }
        setSync('error');
        showToast(err?.message || '保存失败，稍后重试');
      }
    },
    [refreshList, showToast]
  );
  performSaveRef.current = performSave;

  /** 冲突处理：用户显式选择后才允许 force 覆盖，否则用云端版本替换本地 */
  const resolveConflict = useCallback(
    (mode: 'mine' | 'remote') => {
      const current = conflict;
      if (!current) return;
      pendingConflicts.current.delete(current.noteId);
      pendingDrafts.current.delete(current.noteId);
      setConflict(null);
      if (activeIdRef.current !== current.noteId) return;

      if (mode === 'remote') {
        const remote = current.remote;
        draftRef.current = { title: remote.title, content: remote.content, version: remote.version };
        activeNoteRef.current = remote;
        dirtyRef.current = false;
        setActiveNote(remote);
        setSync('saved');
        showToast('已切换为云端版本');
      } else {
        const local = current.local;
        draftRef.current = { ...local };
        dirtyRef.current = true;
        setActiveNote((prev) =>
          prev && prev.id === current.noteId
            ? { ...prev, title: local.title, content: local.content, version: current.remote.version }
            : prev
        );
        void performSave({ force: true, flush: true });
        showToast('已保留你的修改');
      }
    },
    [conflict, performSave, showToast]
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
      saveTimer.current = window.setTimeout(() => performSave(), SAVE_DELAY);
    },
    [performSave]
  );

  /** 选中便签：切走前把未保存的草稿按原 id 存快照并立即发出，避免落到新便签上或失败时丢失 */
  const selectNote = useCallback(
    (id: string) => {
      const oldId = activeIdRef.current;
      if (id === oldId) return;
      if (dirtyRef.current && oldId && draftRef.current) {
        if (saveTimer.current) {
          window.clearTimeout(saveTimer.current);
          saveTimer.current = null;
        }
        const draft = { ...draftRef.current };
        const seq = nextSeq(oldId);
        pendingDrafts.current.set(oldId, { draft, seq });
        void performSave({ flush: true, snapshot: { id: oldId, draft, seq } });
      }
      draftRef.current = null;
      dirtyRef.current = false;
      activeNoteRef.current = null;
      activeIdRef.current = id;
      setActiveId(id);
      setConflict(pendingConflicts.current.get(id) ?? null);
    },
    [performSave, nextSeq]
  );

  /** 新建便签：保存旧草稿与创建并行，创建结果直接填入编辑器，列表刷新放后台 */
  const newNote = useCallback(async () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    // 旧草稿按 id 存快照后再保存，失败时保留以便切回重试
    const oldId = activeIdRef.current;
    let pending: Promise<void> = Promise.resolve();
    if (dirtyRef.current && oldId && draftRef.current) {
      const draft = { ...draftRef.current };
      const seq = nextSeq(oldId);
      pendingDrafts.current.set(oldId, { draft, seq });
      pending = performSave({ flush: true, snapshot: { id: oldId, draft, seq } });
    }
    try {
      const [, created] = await Promise.all([pending, api.createNote()]);
      activeNoteRef.current = created;
      draftRef.current = { title: created.title, content: created.content, version: created.version };
      dirtyRef.current = false;
      activeIdRef.current = created.id;
      setActiveNote(created);
      setActiveId(created.id);
      setConflict(null);
      setSync('saved');
      void refreshList();
    } catch (err: any) {
      setSync('error');
      showToast(err?.message || '新建失败，请重试');
      // 创建可能已经成功、只是保存旧草稿出错，刷新列表避免新便签要等下一轮轮询才出现
      void refreshList();
    }
  }, [performSave, refreshList, showToast, nextSeq]);

  /** 删除便签：立即从列表移除并反馈，网络请求与列表校准放后台，失败回滚 */
  const removeNote = useCallback(
    async (id: string) => {
      if (!window.confirm('确定要删除这条便签吗？此操作不可恢复。')) return;
      const previous = notesRef.current;
      const next = previous.filter((n) => n.id !== id);
      notesRef.current = next;
      setNotes(next);
      showToast('已删除');
      pendingConflicts.current.delete(id);
      pendingDrafts.current.delete(id);
      if (conflict?.noteId === id) setConflict(null);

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
    [conflict, refreshList, showToast]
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
    conflict,
    resolveConflict,
    newNote,
    removeNote,
    refreshList,
  };
}
