"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  BookOpen, Bookmark, CheckSquare, Cloud, FileText, Grid2X2,
  Plus, Search, Settings, Youtube, RefreshCw, LogOut, Trash2,
  Edit2, Pin, PinOff, X, AlertCircle, AlertTriangle, Play,
  ExternalLink, Link2, Sparkles, Upload, Eye, Check, Calendar, Wrench
} from "lucide-react";
import { useAuth } from "./auth-provider";
import AuthPage from "./auth/page";
import { UtilitiesPanel } from "../components/utilities-panel";
import { SettingsPanel } from "../components/settings-panel";
import { notesSyncEngine } from "../lib/notes";
import {
  createDocumentReadUrl,
  deleteStoredDocument,
  uploadPrivateDocument,
} from "../lib/storage";
import {
  collectWorkspaceTags,
  formatFileSize,
  generateUuid,
  getHostnameLabel,
  parseAndValidateHttpUrl,
  searchWorkspaceItems,
  sortActiveByUpdated,
  validateDocumentFile,
  type ArthaItem,
  type DocumentItem,
  type DocumentReadingBookmark,
  type ItemType,
  type NoteItem,
  type SavedLinkItem,
  type SyncConflict,
  type SyncStatus,
  type TaskChecklistItem,
  type TaskItem,
} from "@artha/shared";

const nav = [
  { label: "Overview", icon: Grid2X2 },
  { label: "Search", icon: Search },
  { label: "Notes", icon: FileText },
  { label: "Library", icon: BookOpen },
  { label: "YouTube", icon: Youtube },
  { label: "Bookmarks", icon: Bookmark },
  { label: "Tasks", icon: CheckSquare },
  { label: "Utilities", icon: Wrench },
  { label: "Settings", icon: Settings },
];

function formatSyncLabel(
  syncStatus: SyncStatus,
  pendingCount: number,
  conflictCount: number
): string {
  if (syncStatus === "syncing") return "Syncing…";
  if (syncStatus === "sync_failed") return "Sync failed";
  if (conflictCount > 0) {
    return `${conflictCount} conflict${conflictCount === 1 ? "" : "s"}`;
  }
  if (syncStatus === "changes_pending") {
    return `Changes pending (${pendingCount})`;
  }
  if (syncStatus === "up_to_date") return "Up to date";
  return "Not synced yet";
}

function getDocumentKindLabel(mimeType?: string): string {
  if (!mimeType) return "FILE";
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType === "application/epub+zip") return "EPUB";
  if (mimeType === "text/plain") return "TXT";
  if (mimeType.startsWith("image/")) return "IMAGE";
  return "FILE";
}

function isOverdueDate(due?: string | null, completed?: boolean): boolean {
  if (!due || completed) return false;
  const today = new Date().toISOString().slice(0, 10);
  return due < today;
}

export default function Home() {
  const { session, user, loading: authLoading, signOut } = useAuth();
  const [active, setActive] = useState("Overview");
  const [query, setQuery] = useState("");
  const [globalQuery, setGlobalQuery] = useState("");
  const [globalTypeFilter, setGlobalTypeFilter] = useState<ItemType | "all">("all");
  const [globalTagFilter, setGlobalTagFilter] = useState<string | null>(null);
  const [selectedCollection, setSelectedCollection] = useState<string>("All");
  const [taskStatusFilter, setTaskStatusFilter] = useState<"all" | "open" | "done">("all");

  // Local-first Workspace & Manual Sync State
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [bookmarks, setBookmarks] = useState<SavedLinkItem[]>([]);
  const [youtubeItems, setYoutubeItems] = useState<SavedLinkItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("not_synced");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [localLoading, setLocalLoading] = useState(true);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  // Note Editor Modal State
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteTags, setNoteTags] = useState("");
  const [noteIsPinned, setNoteIsPinned] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Task Editor Modal State
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDetails, setTaskDetails] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [taskTags, setTaskTags] = useState("");
  const [taskChecklist, setTaskChecklist] = useState<TaskChecklistItem[]>([]);
  const [newStepText, setNewStepText] = useState("");
  const [taskSaving, setTaskSaving] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);

  // Link / YouTube Editor Modal State
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [linkKind, setLinkKind] = useState<"bookmark" | "youtube">("bookmark");
  const [editingLink, setEditingLink] = useState<SavedLinkItem | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  const [linkDescription, setLinkDescription] = useState("");
  const [linkCollection, setLinkCollection] = useState("");
  const [linkTags, setLinkTags] = useState("");
  const [linkThumbnail, setLinkThumbnail] = useState<string | null>(null);
  const [linkChannel, setLinkChannel] = useState<string>("");
  const [fetchingMeta, setFetchingMeta] = useState(false);
  const [linkSaving, setLinkSaving] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  // Document Upload / Edit Modal State
  const [isDocModalOpen, setIsDocModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<DocumentItem | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pendingUploadId, setPendingUploadId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState("");
  const [docDescription, setDocDescription] = useState("");
  const [docCollection, setDocCollection] = useState("");
  const [docTags, setDocTags] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [docSaving, setDocSaving] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  // Document Reader Modal State
  const [readingDoc, setReadingDoc] = useState<DocumentItem | null>(null);
  const [readingUrl, setReadingUrl] = useState<string | null>(null);
  const [readingText, setReadingText] = useState<string | null>(null);
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [readerPage, setReaderPage] = useState("");
  const [readerTotalPages, setReaderTotalPages] = useState("");
  const [readerNote, setReaderNote] = useState("");
  const [readerBookmarks, setReaderBookmarks] = useState<DocumentReadingBookmark[]>([]);
  const [newReaderBmLabel, setNewReaderBmLabel] = useState("");
  const [savingReadingProgress, setSavingReadingProgress] = useState(false);
  const [deviceId, setDeviceId] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Embedded YouTube Player Modal State
  const [playingVideo, setPlayingVideo] = useState<SavedLinkItem | null>(null);

  // Conflict Modal State
  const [activeConflict, setActiveConflict] = useState<SyncConflict | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);

  const refreshLocalState = useCallback(async () => {
    if (!user) return;
    try {
      const state = await notesSyncEngine.getState(user.id);
      setNotes(state.notes);
      setBookmarks(state.bookmarks);
      setYoutubeItems(state.youtubeItems);
      setDocuments(state.documents);
      setTasks(state.tasks);
      setPendingCount(state.pendingCount);
      setConflicts(state.conflicts);
      setLastSyncedAt(state.lastSyncedAt);
      setDeviceId(state.deviceId);
      setSyncStatus((prev) => (prev === "syncing" ? prev : state.status));
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : "Failed to read local storage");
    } finally {
      setLocalLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      setLocalLoading(true);
      refreshLocalState();
    }
  }, [user, refreshLocalState]);

  useEffect(() => {
    setSelectedCollection("All");
    setQuery("");
  }, [active]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setActive("Search");
        setTimeout(() => searchInputRef.current?.focus(), 0);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (!isTyping && e.key === "/") {
        e.preventDefault();
        setActive("Search");
        setTimeout(() => searchInputRef.current?.focus(), 0);
        return;
      }
      if (e.key === "Escape") {
        if (isEditorOpen && !editorSaving) setIsEditorOpen(false);
        if (isTaskModalOpen && !taskSaving) setIsTaskModalOpen(false);
        if (isLinkModalOpen && !linkSaving) setIsLinkModalOpen(false);
        if (isDocModalOpen && !docSaving) setIsDocModalOpen(false);
        if (readingDoc) setReadingDoc(null);
        if (playingVideo) setPlayingVideo(null);
        if (activeConflict && !resolvingConflict) setActiveConflict(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isEditorOpen, editorSaving,
    isTaskModalOpen, taskSaving,
    isLinkModalOpen, linkSaving,
    isDocModalOpen, docSaving,
    readingDoc, playingVideo,
    activeConflict, resolvingConflict,
  ]);

  const allActiveItems = useMemo<ArthaItem[]>(
    () => [...notes, ...documents, ...youtubeItems, ...bookmarks, ...tasks],
    [notes, documents, youtubeItems, bookmarks, tasks]
  );

  const recentItems = useMemo(
    () => sortActiveByUpdated(allActiveItems).slice(0, 6),
    [allActiveItems]
  );

  const workspaceTags = useMemo(
    () => collectWorkspaceTags(allActiveItems),
    [allActiveItems]
  );

  const searchResults = useMemo(
    () =>
      searchWorkspaceItems(allActiveItems, globalQuery, {
        type: globalTypeFilter,
        tag: globalTagFilter,
      }),
    [allActiveItems, globalQuery, globalTypeFilter, globalTagFilter]
  );

  if (authLoading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#0c0d12" }}>
        <p style={{ color: "#858695", fontSize: 13 }}>Loading…</p>
      </div>
    );
  }

  if (!session || !user) return <AuthPage />;

  // ─── Notes Handlers ────────────────────────────────────────────────────────
  const openNewNoteModal = () => {
    setEditingNote(null);
    setNoteTitle("");
    setNoteBody("");
    setNoteTags("");
    setNoteIsPinned(false);
    setEditorError(null);
    setIsEditorOpen(true);
  };

  const openEditNoteModal = (note: NoteItem) => {
    setEditingNote(note);
    setNoteTitle(note.title);
    setNoteBody(note.content?.body || "");
    setNoteTags((note.tags || []).join(", "));
    setNoteIsPinned(Boolean(note.content?.is_pinned));
    setEditorError(null);
    setIsEditorOpen(true);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) {
      setEditorError("Title is required");
      return;
    }

    setEditorSaving(true);
    setEditorError(null);
    const tagsArray = noteTags.split(",").map((t) => t.trim()).filter(Boolean);

    try {
      if (editingNote) {
        await notesSyncEngine.updateLocalNote(user.id, editingNote.id, {
          title: noteTitle.trim(),
          body: noteBody,
          tags: tagsArray,
          is_pinned: noteIsPinned,
        });
      } else {
        await notesSyncEngine.createLocalNote(user.id, {
          title: noteTitle.trim(),
          body: noteBody,
          tags: tagsArray,
          is_pinned: noteIsPinned,
        });
      }
      await refreshLocalState();
      setIsEditorOpen(false);
      setActionMessage("Saved locally. Press Sync Now to upload.");
    } catch (err: unknown) {
      setEditorError(err instanceof Error ? err.message : "Error saving note locally");
    } finally {
      setEditorSaving(false);
    }
  };

  const handleDeleteItem = async (item: ArthaItem, label = "item") => {
    if (!confirm(`Are you sure you want to delete this ${label}?`)) return;
    try {
      if (item.type === "document" && item.storage_path) {
        try {
          await deleteStoredDocument(item.storage_path);
        } catch {
          // Best-effort storage cleanup
        }
      }
      await notesSyncEngine.deleteLocalItem(user.id, item.id);
      await refreshLocalState();
      setActionMessage(`Deleted ${label} locally. Press Sync Now to sync deletion.`);
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : `Failed to delete ${label}`);
    }
  };

  const handleTogglePin = async (note: NoteItem) => {
    try {
      await notesSyncEngine.updateLocalNote(user.id, note.id, {
        is_pinned: !note.content?.is_pinned,
      });
      await refreshLocalState();
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : "Failed to update pin");
    }
  };

  // ─── Task Handlers ─────────────────────────────────────────────────────────
  const openNewTaskModal = () => {
    setEditingTask(null);
    setTaskTitle("");
    setTaskDetails("");
    setTaskDueDate("");
    setTaskTags("");
    setTaskChecklist([]);
    setNewStepText("");
    setTaskError(null);
    setIsTaskModalOpen(true);
  };

  const openEditTaskModal = (task: TaskItem) => {
    setEditingTask(task);
    setTaskTitle(task.title);
    setTaskDetails(task.description || "");
    setTaskDueDate(task.content?.due_date || "");
    setTaskTags((task.tags || []).join(", "));
    setTaskChecklist(Array.isArray(task.content?.checklist) ? task.content.checklist : []);
    setNewStepText("");
    setTaskError(null);
    setIsTaskModalOpen(true);
  };

  const addChecklistStep = () => {
    const trimmed = newStepText.trim();
    if (!trimmed) return;
    setTaskChecklist((prev) => [
      ...prev,
      { id: generateUuid(), text: trimmed, done: false },
    ]);
    setNewStepText("");
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) {
      setTaskError("Task title is required");
      return;
    }

    setTaskSaving(true);
    setTaskError(null);
    const tagsArray = taskTags.split(",").map((t) => t.trim()).filter(Boolean);

    try {
      if (editingTask) {
        await notesSyncEngine.updateLocalTask(user.id, editingTask.id, {
          title: taskTitle.trim(),
          details: taskDetails.trim() || null,
          due_date: taskDueDate.trim() || null,
          checklist: taskChecklist,
          tags: tagsArray,
        });
      } else {
        await notesSyncEngine.createLocalTask(user.id, {
          title: taskTitle.trim(),
          details: taskDetails.trim() || undefined,
          completed: false,
          due_date: taskDueDate.trim() || null,
          checklist: taskChecklist,
          tags: tagsArray,
        });
      }
      await refreshLocalState();
      setIsTaskModalOpen(false);
      setActionMessage("Task saved locally. Press Sync Now to upload.");
    } catch (err: unknown) {
      setTaskError(err instanceof Error ? err.message : "Failed to save task locally");
    } finally {
      setTaskSaving(false);
    }
  };

  const handleToggleTaskDone = async (task: TaskItem) => {
    try {
      await notesSyncEngine.updateLocalTask(user.id, task.id, {
        completed: !task.content?.completed,
      });
      await refreshLocalState();
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : "Failed to update task");
    }
  };

  const handleToggleChecklistItem = async (task: TaskItem, stepId: string) => {
    const current = Array.isArray(task.content?.checklist) ? task.content.checklist : [];
    const nextChecklist = current.map((step) =>
      step.id === stepId ? { ...step, done: !step.done } : step
    );
    try {
      await notesSyncEngine.updateLocalTask(user.id, task.id, {
        checklist: nextChecklist,
      });
      await refreshLocalState();
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : "Failed to update checklist item");
    }
  };

  // ─── Bookmark & YouTube Handlers ──────────────────────────────────────────
  const openNewLinkModal = (kind: "bookmark" | "youtube") => {
    setEditingLink(null);
    setLinkKind(kind);
    setLinkUrl("");
    setLinkTitle("");
    setLinkDescription("");
    setLinkCollection("");
    setLinkTags("");
    setLinkThumbnail(null);
    setLinkChannel("");
    setLinkError(null);
    setIsLinkModalOpen(true);
  };

  const openEditLinkModal = (item: SavedLinkItem) => {
    setEditingLink(item);
    setLinkKind(item.type);
    setLinkUrl(item.url || "");
    setLinkTitle(item.title);
    setLinkDescription(item.description || "");
    setLinkCollection(item.content?.collection || "");
    setLinkTags((item.tags || []).join(", "));
    setLinkThumbnail(item.content?.thumbnail_url || null);
    setLinkChannel(item.content?.channel_name || "");
    setLinkError(null);
    setIsLinkModalOpen(true);
  };

  const handleFetchMetadata = async () => {
    const valid = parseAndValidateHttpUrl(linkUrl);
    if (!valid) {
      setLinkError("Enter a valid http:// or https:// URL first.");
      return;
    }
    setLinkError(null);
    setFetchingMeta(true);
    try {
      const res = await fetch("/api/metadata", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ url: valid }),
      });
      if (!res.ok) {
        setLinkError("Could not fetch page info; you can enter a title manually.");
        return;
      }
      const meta = (await res.json()) as {
        title?: string;
        description?: string;
        thumbnailUrl?: string;
        channelName?: string;
      };
      if (meta.title && !linkTitle.trim()) setLinkTitle(meta.title);
      if (meta.description && !linkDescription.trim()) setLinkDescription(meta.description);
      if (meta.thumbnailUrl) setLinkThumbnail(meta.thumbnailUrl);
      if (meta.channelName) setLinkChannel(meta.channelName);
    } catch {
      setLinkError("Metadata lookup failed; you can still save manually.");
    } finally {
      setFetchingMeta(false);
    }
  };

  const handleSaveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const validUrl = parseAndValidateHttpUrl(linkUrl);
    if (!validUrl) {
      setLinkError("Please enter a valid http:// or https:// URL.");
      return;
    }

    setLinkSaving(true);
    setLinkError(null);
    const tagsArray = linkTags.split(",").map((t) => t.trim()).filter(Boolean);

    try {
      if (editingLink) {
        await notesSyncEngine.updateLocalLink(user.id, editingLink.id, {
          url: validUrl,
          title: linkTitle.trim() || getHostnameLabel(validUrl) || "Saved link",
          description: linkDescription.trim() || null,
          collection: linkCollection.trim() || null,
          tags: tagsArray,
          thumbnail_url: linkThumbnail,
          channel_name: linkChannel.trim() || null,
        });
      } else {
        await notesSyncEngine.createLocalLink(user.id, {
          url: validUrl,
          kind: linkKind,
          title: linkTitle.trim() || undefined,
          description: linkDescription.trim() || undefined,
          collection: linkCollection.trim() || undefined,
          tags: tagsArray,
          thumbnail_url: linkThumbnail,
          channel_name: linkChannel.trim() || undefined,
        });
      }
      await refreshLocalState();
      setIsLinkModalOpen(false);
      setActionMessage("Saved locally. Press Sync Now to upload.");
    } catch (err: unknown) {
      setLinkError(err instanceof Error ? err.message : "Failed to save link locally");
    } finally {
      setLinkSaving(false);
    }
  };

  // ─── Library / Document Handlers ──────────────────────────────────────────
  const openUploadDocModal = () => {
    setEditingDoc(null);
    setSelectedFile(null);
    setPendingUploadId(null);
    setDocTitle("");
    setDocDescription("");
    setDocCollection("");
    setDocTags("");
    setUploadProgress(0);
    setDocError(null);
    setIsDocModalOpen(true);
  };

  const openEditDocModal = (doc: DocumentItem) => {
    setEditingDoc(doc);
    setSelectedFile(null);
    setPendingUploadId(null);
    setDocTitle(doc.title);
    setDocDescription(doc.description || "");
    setDocCollection(doc.content?.collection || "");
    setDocTags((doc.tags || []).join(", "));
    setUploadProgress(0);
    setDocError(null);
    setIsDocModalOpen(true);
  };

  const handleFileChange = (file: File | null) => {
    setDocError(null);
    setUploadProgress(0);
    setPendingUploadId(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const check = validateDocumentFile({
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    });
    if (!check.ok) {
      setSelectedFile(null);
      setDocError(check.error);
      return;
    }
    setSelectedFile(file);
    setPendingUploadId(generateUuid());
    if (!docTitle.trim()) {
      setDocTitle(file.name.replace(/\.[^.]+$/, ""));
    }
  };

  const handleSaveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    setDocError(null);
    const tagsArray = docTags.split(",").map((t) => t.trim()).filter(Boolean);

    if (editingDoc) {
      if (!docTitle.trim()) {
        setDocError("Title is required");
        return;
      }
      setDocSaving(true);
      try {
        await notesSyncEngine.updateLocalDocument(user.id, editingDoc.id, {
          title: docTitle.trim(),
          description: docDescription.trim() || null,
          collection: docCollection.trim() || null,
          tags: tagsArray,
        });
        await refreshLocalState();
        setIsDocModalOpen(false);
        setActionMessage("Document metadata saved locally. Press Sync Now to sync.");
      } catch (err: unknown) {
        setDocError(err instanceof Error ? err.message : "Failed to update document");
      } finally {
        setDocSaving(false);
      }
      return;
    }

    if (!selectedFile) {
      setDocError("Please select a file (PDF, EPUB, TXT, PNG, or JPEG).");
      return;
    }

    const docId = pendingUploadId ?? generateUuid();
    setPendingUploadId(docId);
    setDocSaving(true);
    setUploadProgress(0);

    try {
      const uploaded = await uploadPrivateDocument(user.id, selectedFile, {
        documentId: docId,
        onProgress: setUploadProgress,
      });

      await notesSyncEngine.createLocalDocument(user.id, {
        id: uploaded.documentId,
        title: docTitle.trim() || uploaded.sanitizedName,
        storage_path: uploaded.storagePath,
        original_file_name: uploaded.sanitizedName,
        mime_type: uploaded.mimeType,
        file_size: uploaded.fileSize,
        storage_provider: "supabase",
        collection: docCollection.trim() || undefined,
        tags: tagsArray,
        description: docDescription.trim() || undefined,
      });

      await refreshLocalState();
      setIsDocModalOpen(false);
      setActionMessage("File uploaded to private storage. Press Sync Now to sync metadata.");
    } catch (err: unknown) {
      setDocError(
        err instanceof Error
          ? `${err.message} (You can retry safely without duplicating the file.)`
          : "Upload failed."
      );
    } finally {
      setDocSaving(false);
    }
  };

  const openDocumentReader = async (doc: DocumentItem) => {
    setReadingDoc(doc);
    setReadingUrl(null);
    setReadingText(null);
    setReaderError(null);
    setReaderPage(doc.content?.reading_page ? String(doc.content.reading_page) : "");
    setReaderTotalPages(doc.content?.total_pages ? String(doc.content.total_pages) : "");
    setReaderNote(doc.content?.reading_note || "");
    setReaderBookmarks(Array.isArray(doc.content?.reading_bookmarks) ? doc.content.reading_bookmarks : []);
    setNewReaderBmLabel("");

    if (!doc.storage_path) {
      setReaderError("No storage path recorded for this document.");
      return;
    }

    setReaderLoading(true);
    try {
      const signed = await createDocumentReadUrl(doc.storage_path);
      setReadingUrl(signed);
      if (doc.content?.mime_type === "text/plain") {
        const res = await fetch(signed);
        if (res.ok) setReadingText(await res.text());
      }
    } catch (err: unknown) {
      setReaderError(err instanceof Error ? err.message : "Failed to open private file");
    } finally {
      setReaderLoading(false);
    }
  };

  const handleSaveReadingProgress = async (nextBookmarks = readerBookmarks) => {
    if (!readingDoc || !user) return;
    setSavingReadingProgress(true);
    try {
      const pageNum = readerPage.trim() ? Math.max(1, parseInt(readerPage, 10)) : null;
      const totalNum = readerTotalPages.trim() ? Math.max(1, parseInt(readerTotalPages, 10)) : null;
      const updated = await notesSyncEngine.updateLocalDocument(user.id, readingDoc.id, {
        reading_page: Number.isFinite(pageNum) ? pageNum : null,
        total_pages: Number.isFinite(totalNum) ? totalNum : null,
        reading_note: readerNote.trim() || null,
        reading_bookmarks: nextBookmarks,
      });
      setReadingDoc(updated);
      await refreshLocalState();
      setActionMessage("Reading position saved locally.");
    } catch (err: unknown) {
      setReaderError(err instanceof Error ? err.message : "Failed to save reading progress");
    } finally {
      setSavingReadingProgress(false);
    }
  };

  const handleAddReaderBookmark = async () => {
    const label = newReaderBmLabel.trim() || (readerPage.trim() ? `Page ${readerPage.trim()}` : "Bookmark");
    const pageNum = readerPage.trim() ? parseInt(readerPage, 10) : undefined;
    const next: DocumentReadingBookmark[] = [
      ...readerBookmarks,
      {
        id: generateUuid(),
        label,
        page: pageNum && Number.isFinite(pageNum) ? pageNum : undefined,
        created_at: new Date().toISOString(),
      },
    ];
    setReaderBookmarks(next);
    setNewReaderBmLabel("");
    await handleSaveReadingProgress(next);
  };

  const handleClearLocalCache = async () => {
    if (!user) return;
    await notesSyncEngine.clearLocalWorkspace(user.id);
    await refreshLocalState();
    setActionMessage("Local cache cleared. Press Sync Now to pull from cloud.");
  };

  // ─── Open Any Item From Search or Overview ────────────────────────────────
  const openWorkspaceItem = (item: ArthaItem) => {
    if (item.type === "youtube") {
      setActive("YouTube");
      setPlayingVideo(item as SavedLinkItem);
    } else if (item.type === "bookmark") {
      setActive("Bookmarks");
      openEditLinkModal(item as SavedLinkItem);
    } else if (item.type === "document") {
      setActive("Library");
      openDocumentReader(item as DocumentItem);
    } else if (item.type === "task") {
      setActive("Tasks");
      openEditTaskModal(item as TaskItem);
    } else {
      setActive("Notes");
      openEditNoteModal(item as NoteItem);
    }
  };

  // ─── Sync & Conflict Handlers ─────────────────────────────────────────────
  async function sync() {
    if (!user || syncStatus === "syncing") return;
    setSyncStatus("syncing");
    setSyncError(null);
    setActionMessage(null);

    try {
      const result = await notesSyncEngine.sync(user.id);
      await refreshLocalState();
      if (result.conflicts.length > 0) {
        setActiveConflict(result.conflicts[0]);
      } else {
        setActionMessage(`Synced: ${result.pushed} pushed, ${result.pulled} pulled.`);
      }
    } catch (err: unknown) {
      setSyncStatus("sync_failed");
      setSyncError(err instanceof Error ? err.message : "Sync failed. Your local changes are preserved.");
    }
  }

  async function handleResolveConflict(choice: "keep_local" | "keep_remote") {
    if (!user || !activeConflict) return;
    setResolvingConflict(true);
    try {
      const nextState = await notesSyncEngine.resolveConflictChoice(
        user.id,
        activeConflict.itemId,
        choice
      );
      await refreshLocalState();
      setActiveConflict(nextState.conflicts[0] ?? null);
      setActionMessage(
        choice === "keep_local"
          ? "Local version kept and queued. Press Sync Now to push."
          : "Server version applied."
      );
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : "Failed to resolve conflict");
    } finally {
      setResolvingConflict(false);
    }
  }

  // ─── Filtered Collections ─────────────────────────────────────────────────
  const filteredNotes = notes.filter((n) => {
    const q = query.toLowerCase();
    return (
      n.title.toLowerCase().includes(q) ||
      (n.content?.body || "").toLowerCase().includes(q) ||
      (n.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const activeLinks = active === "YouTube" ? youtubeItems : bookmarks;
  const linkCollections = Array.from(
    new Set(activeLinks.map((x) => x.content?.collection).filter(Boolean) as string[])
  );

  const filteredLinks = activeLinks.filter((item) => {
    if (selectedCollection !== "All" && item.content?.collection !== selectedCollection) return false;
    const q = query.toLowerCase();
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.description || "").toLowerCase().includes(q) ||
      (item.url || "").toLowerCase().includes(q) ||
      (item.content?.collection || "").toLowerCase().includes(q) ||
      (item.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const docCollections = Array.from(
    new Set(documents.map((d) => d.content?.collection).filter(Boolean) as string[])
  );
  const filteredDocs = documents.filter((doc) => {
    if (selectedCollection !== "All" && doc.content?.collection !== selectedCollection) return false;
    const q = query.toLowerCase();
    if (!q) return true;
    return (
      doc.title.toLowerCase().includes(q) ||
      (doc.content?.original_file_name || "").toLowerCase().includes(q) ||
      (doc.description || "").toLowerCase().includes(q) ||
      (doc.content?.collection || "").toLowerCase().includes(q) ||
      (doc.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const filteredTasks = tasks.filter((task) => {
    const done = Boolean(task.content?.completed);
    if (taskStatusFilter === "open" && done) return false;
    if (taskStatusFilter === "done" && !done) return false;
    const q = query.toLowerCase();
    if (!q) return true;
    const stepsText = (task.content?.checklist || []).map((s) => s.text).join(" ").toLowerCase();
    return (
      task.title.toLowerCase().includes(q) ||
      (task.description || "").toLowerCase().includes(q) ||
      stepsText.includes(q) ||
      (task.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const openTasksCount = tasks.filter((t) => !t.content?.completed).length;
  const initials = user.email?.[0]?.toUpperCase() ?? "?";
  const syncLabel = formatSyncLabel(syncStatus, pendingCount, conflicts.length);

  const getNavCount = (label: string) => {
    if (label === "Notes") return notes.length;
    if (label === "Library") return documents.length;
    if (label === "YouTube") return youtubeItems.length;
    if (label === "Bookmarks") return bookmarks.length;
    if (label === "Tasks") return openTasksCount;
    return 0;
  };

  return (
    <main className="shell">
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="brand"><b>A</b> Artha</div>
        <p className="muted tiny">WORKSPACE</p>
        {nav.map(({ label, icon: Icon }) => {
          const count = getNavCount(label);
          return (
            <button
              type="button"
              key={label}
              className={`nav ${active === label ? "active" : ""}`}
              aria-current={active === label ? "page" : undefined}
              onClick={() => setActive(label)}
            >
              <Icon size={17} />
              <span>{label}</span>
              {count > 0 && (
                <small style={{ marginLeft: "auto", background: "#252636", color: "#a895ff", padding: "2px 6px", borderRadius: 10, fontSize: 10 }}>
                  {count}
                </small>
              )}
            </button>
          );
        })}
        <div className="sidebottom">
          <div className="cloud">
            <Cloud size={18} />
            <div>
              <b>Manual sync</b>
              <small>
                {lastSyncedAt
                  ? `Last: ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : "Not synced yet"}
              </small>
            </div>
          </div>
          <div className="profile">
            <span style={{ width: 28, height: 28, borderRadius: "50%", background: "#a895ff", color: "#171326", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12, flexShrink: 0 }}>
              {initials}
            </span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {user.email}
              <small>Personal account</small>
            </span>
            <button type="button" onClick={signOut} title="Sign out" aria-label="Sign out" style={{ marginLeft: "auto", background: "none", border: "none", color: "#555", cursor: "pointer", padding: 4 }}>
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      <section id="main-content" className="main" tabIndex={-1}>
        <header>
          <div className="crumb">Workspace <span>/</span> {active}</div>
          <div className="topright">
            <label className="header-search">
              <Search size={14} />
              <input
                ref={searchInputRef}
                value={globalQuery}
                onChange={(e) => {
                  setGlobalQuery(e.target.value);
                  if (active !== "Search") setActive("Search");
                }}
                onFocus={() => {
                  if (globalQuery && active !== "Search") setActive("Search");
                }}
                placeholder="Search everything… (Ctrl+K)"
                aria-label="Global workspace search"
              />
              {globalQuery && (
                <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => setGlobalQuery("")}>
                  <X size={12} />
                </button>
              )}
            </label>
            <span className={`sync-pill ${syncStatus}`} role="status" aria-live="polite">
              ● {syncLabel}
            </span>
            <button type="button" className="sync" onClick={sync} disabled={syncStatus === "syncing"}>
              <RefreshCw size={14} />
              {syncStatus === "syncing" ? "Syncing…" : syncStatus === "sync_failed" ? "Retry Sync" : "Sync Now"}
            </button>
          </div>
        </header>

        <div className="content">
          {syncError && (
            <div className="alert-banner error" role="alert">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AlertCircle size={16} />
                <span>{syncError}</span>
              </div>
              <button type="button" className="btn-secondary" onClick={sync}>Retry</button>
            </div>
          )}

          {conflicts.length > 0 && (
            <div className="alert-banner conflict" role="alert">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AlertTriangle size={16} />
                <span>{conflicts.length} sync conflict{conflicts.length === 1 ? "" : "s"} detected. Review before overwriting.</span>
              </div>
              <button type="button" className="btn-secondary" onClick={() => setActiveConflict(conflicts[0])}>Resolve</button>
            </div>
          )}

          {actionMessage && !syncError && (
            <p style={{ fontSize: 11, color: "#858695", margin: "0 0 14px" }}>{actionMessage}</p>
          )}

          {/* ─── Unified Search & Tags Tab ────────────────────────────────── */}
          {active === "Search" ? (
            <div>
              <div style={{ marginBottom: 20 }}>
                <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Search &amp; Tags</h1>
                <p className="intro">Search across all notes, documents, YouTube videos, bookmarks, and tasks.</p>
              </div>

              <div className="sectionhead">
                <label className="search" style={{ width: "100%" }}>
                  <Search size={15} />
                  <input
                    value={globalQuery}
                    onChange={(e) => setGlobalQuery(e.target.value)}
                    placeholder="Search titles, content, URLs, filenames, checklist items, or tags…"
                    aria-label="Unified search"
                    autoFocus
                  />
                  {globalQuery && (
                    <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => setGlobalQuery("")}>
                      <X size={13} />
                    </button>
                  )}
                </label>
              </div>

              <div className="filter-row">
                {(
                  [
                    ["all", "All"],
                    ["note", "Notes"],
                    ["document", "Library"],
                    ["youtube", "YouTube"],
                    ["bookmark", "Bookmarks"],
                    ["task", "Tasks"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    className={`chip ${globalTypeFilter === key ? "active" : ""}`}
                    onClick={() => setGlobalTypeFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {workspaceTags.length > 0 && (
                <div className="filter-row">
                  {globalTagFilter && (
                    <button type="button" className="chip active" onClick={() => setGlobalTagFilter(null)}>
                      #{globalTagFilter} ×
                    </button>
                  )}
                  {workspaceTags.slice(0, 12).map(({ tag, count }) => (
                    <button
                      type="button"
                      key={tag}
                      className={`chip ${globalTagFilter === tag ? "active" : ""}`}
                      onClick={() => setGlobalTagFilter(globalTagFilter === tag ? null : tag)}
                    >
                      #{tag} ({count})
                    </button>
                  ))}
                </div>
              )}

              {searchResults.length === 0 ? (
                <div className="empty-state">
                  <Search size={36} color="#454659" />
                  <p>No items match your search or filters.</p>
                </div>
              ) : (
                <div className="list">
                  {searchResults.map((item) => {
                    const iconColor =
                      item.type === "youtube" ? "red"
                        : item.type === "bookmark" ? "green"
                        : item.type === "document" ? "blue"
                        : item.type === "task" ? "purple"
                        : "purple";
                    const Icon =
                      item.type === "youtube" ? Youtube
                        : item.type === "bookmark" ? Link2
                        : item.type === "document" ? BookOpen
                        : item.type === "task" ? CheckSquare
                        : FileText;
                    const subtitle =
                      item.type === "note"
                        ? ((item.content as { body?: string })?.body || "No preview text")
                        : item.type === "document"
                          ? `${(item.content as { original_file_name?: string })?.original_file_name || "Document"} · ${formatFileSize((item.content as { file_size?: number })?.file_size)}`
                          : item.type === "task"
                            ? `${(item.content as { completed?: boolean })?.completed ? "Completed" : "Open"}${item.description ? ` · ${item.description}` : ""}`
                            : getHostnameLabel(item.url) || item.description || item.type;

                    return (
                      <button type="button" key={item.id} className="item" onClick={() => openWorkspaceItem(item)}>
                        <span className={`icon ${iconColor}`}><Icon size={18} /></span>
                        <span className="itemtext">
                          <b>{item.title}</b>
                          <small>{subtitle}</small>
                        </span>
                        {item.tags && item.tags.length > 0 && (
                          <span style={{ fontSize: 10, color: "#a895ff" }}>
                            {item.tags.slice(0, 2).map((t) => `#${t}`).join(" ")}
                          </span>
                        )}
                        <label className="pill">{item.type.toUpperCase()}</label>
                        <span>↗</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

          /* ─── Tasks & Checklists Tab ───────────────────────────────────── */
          ) : active === "Tasks" ? (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                  <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Tasks</h1>
                  <p className="intro">Track to-dos, due dates, and checklists locally with manual cloud sync.</p>
                </div>
                <button type="button" className="btn-primary" onClick={openNewTaskModal}>
                  <Plus size={16} /> New task
                </button>
              </div>

              <div className="sectionhead">
                <label className="search" style={{ width: "100%" }}>
                  <Search size={15} />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks, checklist steps, or tags…" aria-label="Search tasks" />
                </label>
              </div>

              <div className="filter-row">
                {(
                  [
                    ["all", `All (${tasks.length})`],
                    ["open", `Open (${openTasksCount})`],
                    ["done", `Done (${tasks.length - openTasksCount})`],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} type="button" className={`chip ${taskStatusFilter === k ? "active" : ""}`} onClick={() => setTaskStatusFilter(k)}>
                    {label}
                  </button>
                ))}
              </div>

              {localLoading ? (
                <div className="empty-state"><p>Loading tasks…</p></div>
              ) : filteredTasks.length === 0 ? (
                <div className="empty-state">
                  <CheckSquare size={36} color="#454659" />
                  <p>{query ? "No tasks matching your search." : "No tasks here yet."}</p>
                  <button type="button" className="btn-primary" onClick={openNewTaskModal}><Plus size={15} /> Create a task</button>
                </div>
              ) : (
                <div className="task-list">
                  {filteredTasks.map((task) => {
                    const completed = Boolean(task.content?.completed);
                    const due = task.content?.due_date;
                    const overdue = isOverdueDate(due, completed);
                    const checklist = Array.isArray(task.content?.checklist) ? task.content.checklist : [];
                    const doneSteps = checklist.filter((s) => s.done).length;

                    return (
                      <div key={task.id} className={`task-card ${completed ? "done" : ""}`}>
                        <div className="task-main-row">
                          <button
                            type="button"
                            className={`task-check ${completed ? "checked" : ""}`}
                            aria-label={completed ? "Mark task open" : "Mark task complete"}
                            onClick={() => handleToggleTaskDone(task)}
                          >
                            {completed && <Check size={13} />}
                          </button>

                          <div style={{ flex: 1, minWidth: 0 }}>
                            <h3 className={`task-title ${completed ? "done" : ""}`}>{task.title}</h3>
                            {task.description && (
                              <p className="note-card-body" style={{ marginTop: 4 }}>{task.description}</p>
                            )}
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8, alignItems: "center" }}>
                              {due && (
                                <span className={`due-pill ${overdue ? "overdue" : ""}`} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                                  <Calendar size={11} />
                                  {due}
                                </span>
                              )}
                              {checklist.length > 0 && (
                                <span className="due-pill">{doneSteps}/{checklist.length} steps</span>
                              )}
                              {task.tags?.map((tag) => (
                                <span key={tag} className="tag-badge">#{tag}</span>
                              ))}
                            </div>
                          </div>

                          <div className="note-actions">
                            <button type="button" className="icon-btn" title="Edit task" aria-label="Edit task" onClick={() => openEditTaskModal(task)}><Edit2 size={13} /></button>
                            <button type="button" className="icon-btn" title="Delete task" aria-label="Delete task" onClick={() => handleDeleteItem(task, "task")}><Trash2 size={13} color="#ff969e" /></button>
                          </div>
                        </div>

                        {checklist.length > 0 && (
                          <div className="checklist-box">
                            {checklist.map((step) => (
                              <button
                                key={step.id}
                                type="button"
                                className={`checklist-row ${step.done ? "done" : ""}`}
                                onClick={() => handleToggleChecklistItem(task, step.id)}
                              >
                                <span className={`task-check ${step.done ? "checked" : ""}`} style={{ width: 15, height: 15, borderRadius: 4 }}>
                                  {step.done && <Check size={10} />}
                                </span>
                                <span>{step.text}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          /* ─── Notes Tab ────────────────────────────────────────────────── */
          ) : active === "Notes" ? (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                  <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Notes</h1>
                  <p className="intro">Saved locally in IndexedDB; press Sync Now to sync with Supabase.</p>
                </div>
                <button type="button" className="btn-primary" onClick={openNewNoteModal}><Plus size={16} /> New note</button>
              </div>

              <div className="sectionhead">
                <label className="search" style={{ width: "100%" }}>
                  <Search size={15} />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search notes by title, content, or tag…" aria-label="Search notes" />
                </label>
              </div>

              {localLoading ? (
                <div className="empty-state"><p>Loading your local workspace…</p></div>
              ) : filteredNotes.length === 0 ? (
                <div className="empty-state">
                  <FileText size={36} color="#454659" />
                  <p>{query ? "No notes matching your search." : !lastSyncedAt ? "No local notes yet. Create one or press Sync Now to pull from cloud." : "You have no notes yet."}</p>
                  <div style={{ display: "flex", gap: 10 }}>
                    <button type="button" className="btn-primary" onClick={openNewNoteModal}><Plus size={15} /> Create a note</button>
                    {!lastSyncedAt && <button type="button" className="btn-secondary" onClick={sync}>Sync Now</button>}
                  </div>
                </div>
              ) : (
                <div className="notes-grid">
                  {filteredNotes.map((note) => {
                    const isPinned = Boolean(note.content?.is_pinned);
                    return (
                      <div key={note.id} className={`note-card ${isPinned ? "pinned" : ""}`}>
                        <div className="note-header">
                          <h3 className="note-card-title">{note.title}</h3>
                          <button type="button" className={`icon-btn ${isPinned ? "active" : ""}`} title={isPinned ? "Unpin note" : "Pin note"} aria-label={isPinned ? "Unpin note" : "Pin note"} onClick={() => handleTogglePin(note)}>
                            {isPinned ? <Pin size={15} /> : <PinOff size={15} />}
                          </button>
                        </div>
                        {note.content?.body ? <p className="note-card-body">{note.content.body}</p> : <p className="note-card-body" style={{ fontStyle: "italic", color: "#616275" }}>No additional content</p>}
                        {note.tags && note.tags.length > 0 && (
                          <div className="note-tags">{note.tags.map((tag) => <span key={tag} className="tag-badge">#{tag}</span>)}</div>
                        )}
                        <div className="note-footer">
                          <span className="note-time">
                            {new Date(note.updated_at).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                            {note.revision === 0 ? " · Local draft" : ""}
                          </span>
                          <div className="note-actions">
                            <button type="button" className="icon-btn" title="Edit note" aria-label="Edit note" onClick={() => openEditNoteModal(note)}><Edit2 size={13} /></button>
                            <button type="button" className="icon-btn" title="Delete note" aria-label="Delete note" onClick={() => handleDeleteItem(note, "note")}><Trash2 size={13} color="#ff969e" /></button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          /* ─── Library Tab ──────────────────────────────────────────────── */
          ) : active === "Library" ? (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                  <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Library</h1>
                  <p className="intro">Private PDFs and documents stored in user-scoped Supabase Storage.</p>
                </div>
                <button type="button" className="btn-primary" onClick={openUploadDocModal}><Upload size={15} /> Upload file</button>
              </div>

              <div className="sectionhead">
                <label className="search" style={{ width: "100%" }}>
                  <Search size={15} />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search library by title, file name, collection, or tag…" aria-label="Search library" />
                </label>
              </div>

              {docCollections.length > 0 && (
                <div className="filter-row">
                  {["All", ...docCollections].map((col) => (
                    <button type="button" key={col} className={`chip ${selectedCollection === col ? "active" : ""}`} onClick={() => setSelectedCollection(col)}>{col}</button>
                  ))}
                </div>
              )}

              {localLoading ? (
                <div className="empty-state"><p>Loading library…</p></div>
              ) : filteredDocs.length === 0 ? (
                <div className="empty-state">
                  <BookOpen size={36} color="#454659" />
                  <p>{query ? "No documents matching your search." : "Your library is empty. Upload a PDF, EPUB, text file, or image."}</p>
                  <button type="button" className="btn-primary" onClick={openUploadDocModal}><Upload size={15} /> Upload your first document</button>
                </div>
              ) : (
                <div className="notes-grid">
                  {filteredDocs.map((doc) => {
                    const kindLabel = getDocumentKindLabel(doc.content?.mime_type);
                    return (
                      <div key={doc.id} className="note-card">
                        <div className="note-header">
                          <h3 className="note-card-title">{doc.title}</h3>
                          <span className="pill">{kindLabel}</span>
                        </div>
                        <div className="doc-meta-row">
                          <span>{doc.content?.original_file_name || "Document"}</span>
                          {doc.content?.file_size ? <span>· {formatFileSize(doc.content.file_size)}</span> : null}
                          {doc.content?.collection ? <span className="collection-badge">{doc.content.collection}</span> : null}
                          {doc.content?.reading_page ? (
                            <span className="tag-badge">
                              Page {doc.content.reading_page}
                              {doc.content.reading_progress_pct !== undefined ? ` (${doc.content.reading_progress_pct}%)` : ""}
                            </span>
                          ) : doc.content?.reading_progress_pct !== undefined ? (
                            <span className="tag-badge">{doc.content.reading_progress_pct}% read</span>
                          ) : null}
                        </div>
                        {doc.description && <p className="note-card-body">{doc.description}</p>}
                        {doc.tags && doc.tags.length > 0 && (
                          <div className="note-tags">{doc.tags.map((tag) => <span key={tag} className="tag-badge">#{tag}</span>)}</div>
                        )}
                        <div className="note-footer">
                          <button type="button" className="btn-secondary" style={{ padding: "5px 10px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 5 }} onClick={() => openDocumentReader(doc)}>
                            <Eye size={13} /> Read
                          </button>
                          <div className="note-actions">
                            <button type="button" className="icon-btn" title="Edit details" aria-label="Edit details" onClick={() => openEditDocModal(doc)}><Edit2 size={13} /></button>
                            <button type="button" className="icon-btn" title="Delete document" aria-label="Delete document" onClick={() => handleDeleteItem(doc, "document")}><Trash2 size={13} color="#ff969e" /></button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          /* ─── YouTube Library Tab ──────────────────────────────────────── */
          ) : active === "YouTube" ? (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                  <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>YouTube Library</h1>
                  <p className="intro">Save videos into collections and play via the official embedded player.</p>
                </div>
                <button type="button" className="btn-primary" onClick={() => openNewLinkModal("youtube")}><Plus size={16} /> Save video</button>
              </div>

              <div className="sectionhead">
                <label className="search" style={{ width: "100%" }}>
                  <Search size={15} />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search saved videos by title, collection, or tag…" aria-label="Search YouTube videos" />
                </label>
              </div>

              {linkCollections.length > 0 && (
                <div className="filter-row">
                  {["All", ...linkCollections].map((col) => (
                    <button type="button" key={col} className={`chip ${selectedCollection === col ? "active" : ""}`} onClick={() => setSelectedCollection(col)}>{col}</button>
                  ))}
                </div>
              )}

              {localLoading ? (
                <div className="empty-state"><p>Loading saved videos…</p></div>
              ) : filteredLinks.length === 0 ? (
                <div className="empty-state">
                  <Youtube size={36} color="#454659" />
                  <p>{query ? "No videos matching your search." : "No YouTube videos saved yet."}</p>
                  <button type="button" className="btn-primary" onClick={() => openNewLinkModal("youtube")}><Plus size={15} /> Save your first video</button>
                </div>
              ) : (
                <div className="media-grid">
                  {filteredLinks.map((video) => {
                    const validHref = video.url ? parseAndValidateHttpUrl(video.url) : null;
                    const thumb = video.content?.thumbnail_url;
                    return (
                      <div key={video.id} className="video-card">
                        <button type="button" className="video-thumb-btn" aria-label={`Play ${video.title}`} onClick={() => setPlayingVideo(video)}>
                          {thumb ? <img src={thumb} alt={video.title} loading="lazy" /> : <Youtube size={36} color="#ff969e" />}
                          <span className="video-play-badge"><Play size={28} fill="#ffffff" /></span>
                        </button>
                        <div className="video-body">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                            <h3 className="note-card-title">{video.title}</h3>
                            {video.content?.collection && <span className="collection-badge">{video.content.collection}</span>}
                          </div>
                          {video.content?.channel_name && <small style={{ fontSize: 11, color: "#858695" }}>{video.content.channel_name}</small>}
                          {video.description && <p className="note-card-body">{video.description}</p>}
                          {video.tags && video.tags.length > 0 && (
                            <div className="note-tags">{video.tags.map((tag) => <span key={tag} className="tag-badge">#{tag}</span>)}</div>
                          )}
                          <div className="note-footer" style={{ marginTop: "auto" }}>
                            <button type="button" className="btn-secondary" style={{ padding: "5px 10px", fontSize: 11 }} onClick={() => setPlayingVideo(video)}>Watch</button>
                            <div className="note-actions">
                              {validHref && <a className="icon-btn" href={validHref} target="_blank" rel="noopener noreferrer" title="Open on YouTube" aria-label="Open on YouTube"><ExternalLink size={13} /></a>}
                              <button type="button" className="icon-btn" title="Edit video" aria-label="Edit video" onClick={() => openEditLinkModal(video)}><Edit2 size={13} /></button>
                              <button type="button" className="icon-btn" title="Delete video" aria-label="Delete video" onClick={() => handleDeleteItem(video, "video")}><Trash2 size={13} color="#ff969e" /></button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          /* ─── Website Bookmarks Tab ────────────────────────────────────── */
          ) : active === "Bookmarks" ? (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                  <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Bookmarks</h1>
                  <p className="intro">Save useful websites with descriptions, tags, and collections.</p>
                </div>
                <button type="button" className="btn-primary" onClick={() => openNewLinkModal("bookmark")}><Plus size={16} /> Save link</button>
              </div>

              <div className="sectionhead">
                <label className="search" style={{ width: "100%" }}>
                  <Search size={15} />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search bookmarks by title, URL, collection, or tag…" aria-label="Search bookmarks" />
                </label>
              </div>

              {linkCollections.length > 0 && (
                <div className="filter-row">
                  {["All", ...linkCollections].map((col) => (
                    <button type="button" key={col} className={`chip ${selectedCollection === col ? "active" : ""}`} onClick={() => setSelectedCollection(col)}>{col}</button>
                  ))}
                </div>
              )}

              {localLoading ? (
                <div className="empty-state"><p>Loading bookmarks…</p></div>
              ) : filteredLinks.length === 0 ? (
                <div className="empty-state">
                  <Bookmark size={36} color="#454659" />
                  <p>{query ? "No bookmarks matching your search." : "No website bookmarks saved yet."}</p>
                  <button type="button" className="btn-primary" onClick={() => openNewLinkModal("bookmark")}><Plus size={15} /> Save your first link</button>
                </div>
              ) : (
                <div className="notes-grid">
                  {filteredLinks.map((bm) => {
                    const validHref = bm.url ? parseAndValidateHttpUrl(bm.url) : null;
                    const host = getHostnameLabel(bm.url);
                    return (
                      <div key={bm.id} className="note-card">
                        <div className="note-header">
                          {validHref ? (
                            <a href={validHref} target="_blank" rel="noopener noreferrer" className="bookmark-link">
                              <span>{bm.title}</span><ExternalLink size={13} />
                            </a>
                          ) : (
                            <h3 className="note-card-title">{bm.title}</h3>
                          )}
                          {bm.content?.collection && <span className="collection-badge">{bm.content.collection}</span>}
                        </div>
                        {host && <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "#8ed8ad" }}><Link2 size={12} /><span>{host}</span></div>}
                        {bm.description && <p className="note-card-body">{bm.description}</p>}
                        {bm.tags && bm.tags.length > 0 && (
                          <div className="note-tags">{bm.tags.map((tag) => <span key={tag} className="tag-badge">#{tag}</span>)}</div>
                        )}
                        <div className="note-footer">
                          <span className="note-time">
                            {new Date(bm.updated_at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                            {bm.revision === 0 ? " · Local draft" : ""}
                          </span>
                          <div className="note-actions">
                            <button type="button" className="icon-btn" title="Edit bookmark" aria-label="Edit bookmark" onClick={() => openEditLinkModal(bm)}><Edit2 size={13} /></button>
                            <button type="button" className="icon-btn" title="Delete bookmark" aria-label="Delete bookmark" onClick={() => handleDeleteItem(bm, "bookmark")}><Trash2 size={13} color="#ff969e" /></button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          /* ─── Overview Tab ─────────────────────────────────────────────── */
          ) : active === "Overview" ? (
            <div>
              <div className="eyebrow">YOUR PERSONAL WORKSPACE</div>
              <h1>Everything you save,<br /><em>all in one place.</em></h1>
              <p className="intro">Capture ideas, collect knowledge, and sync across devices when you choose.</p>

              <div className="quick">
                {[
                  { title: "New note", sub: "Capture a thought", icon: FileText, c: "purple", action: openNewNoteModal },
                  { title: "Add a book", sub: "Upload PDF or file", icon: BookOpen, c: "blue", action: openUploadDocModal },
                  { title: "Save a video", sub: "YouTube library", icon: Youtube, c: "red", action: () => openNewLinkModal("youtube") },
                  { title: "New task", sub: "To-do or checklist", icon: CheckSquare, c: "green", action: openNewTaskModal },
                ].map(({ title, sub, icon: Icon, c, action }) => (
                  <button type="button" className="quickcard" key={title} onClick={action}>
                    <span className={`icon ${c}`}><Icon size={19} /></span>
                    <b>{title}</b><small>{sub}</small>
                    <Plus className="plus" size={15} />
                  </button>
                ))}
              </div>

              <div className="sectionhead">
                <div>
                  <h2>Recently added</h2>
                  <p>Your latest notes, documents, videos, bookmarks, and tasks</p>
                </div>
                <button type="button" className="btn-secondary" onClick={() => setActive("Search")}>
                  Search all ({allActiveItems.length}) →
                </button>
              </div>

              {recentItems.length === 0 ? (
                <div className="empty-state" style={{ background: "#12131a", borderRadius: 12, border: "1px solid #282934", padding: "40px 20px" }}>
                  <FileText size={30} color="#454659" />
                  <p>{!lastSyncedAt ? "No local items yet. Create a note/task/file or press Sync Now to fetch from cloud." : "Your workspace is empty."}</p>
                  <div style={{ display: "flex", gap: 10 }}>
                    <button type="button" className="btn-primary" onClick={openNewNoteModal}><Plus size={15} /> Create a note</button>
                    {!lastSyncedAt && <button type="button" className="btn-secondary" onClick={sync}>Sync Now</button>}
                  </div>
                </div>
              ) : (
                <div className="list">
                  {recentItems.map((item) => {
                    const iconColor =
                      item.type === "youtube" ? "red" : item.type === "bookmark" ? "green" : item.type === "document" ? "blue" : "purple";
                    const Icon =
                      item.type === "youtube" ? Youtube : item.type === "bookmark" ? Link2 : item.type === "document" ? BookOpen : item.type === "task" ? CheckSquare : FileText;
                    const subtitle =
                      item.type === "note"
                        ? ((item.content as { body?: string })?.body || "No preview text")
                        : item.type === "document"
                          ? `${(item.content as { original_file_name?: string })?.original_file_name || "Document"} · ${formatFileSize((item.content as { file_size?: number })?.file_size)}`
                          : item.type === "task"
                            ? `${(item.content as { completed?: boolean })?.completed ? "Completed" : "Open"}${item.description ? ` · ${item.description}` : ""}`
                            : getHostnameLabel(item.url) || item.description || item.type;

                    return (
                      <button type="button" key={item.id} className="item" onClick={() => openWorkspaceItem(item)}>
                        <span className={`icon ${iconColor}`}><Icon size={18} /></span>
                        <span className="itemtext">
                          <b>{item.title}</b>
                          <small>{subtitle} · {new Date(item.updated_at).toLocaleDateString()}</small>
                        </span>
                        <label className="pill">{item.type.toUpperCase()}</label>
                        <span>↗</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="banner">
                <Cloud size={22} />
                <div>
                  <b>Your library, everywhere.</b>
                  <p>Edits save locally right away. Press Sync Now to sync with Supabase.</p>
                </div>
                <button type="button" onClick={sync} disabled={syncStatus === "syncing"}>
                  {syncStatus === "syncing" ? "Syncing…" : "Sync workspace →"}
                </button>
              </div>

              <footer>ARTHA · FIND MEANING IN EVERYTHING</footer>
            </div>
          ) : active === "Utilities" ? (
            <UtilitiesPanel />
          ) : active === "Settings" ? (
            <SettingsPanel
              user={user}
              deviceId={deviceId}
              syncStatus={syncStatus}
              lastSyncedAt={lastSyncedAt}
              pendingCount={pendingCount}
              conflictsCount={conflicts.length}
              cachedItemsCount={allActiveItems.length}
              onSyncNow={sync}
              onClearCache={handleClearLocalCache}
              onSignOut={signOut}
            />
          ) : (
            <div style={{ textAlign: "center", padding: "80px 20px" }}>
              <h2>{active} Module</h2>
              <p style={{ color: "#858695", marginTop: 8 }}>This module is not implemented yet.</p>
              <button type="button" className="btn-secondary" style={{ marginTop: 20 }} onClick={() => setActive("Notes")}>
                Go to Notes
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ─── Note Editor Modal ────────────────────────────────────────────── */}
      {isEditorOpen && (
        <div className="modal-overlay" onClick={() => !editorSaving && setIsEditorOpen(false)}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="note-editor-title" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 id="note-editor-title" className="modal-title">{editingNote ? "Edit Note" : "New Note"}</h2>
              <button type="button" className="icon-btn" aria-label="Close modal" onClick={() => setIsEditorOpen(false)} disabled={editorSaving}><X size={18} /></button>
            </div>
            {editorError && <div style={{ background: "#2e181c", border: "1px solid #5a282f", color: "#ff969e", padding: "8px 12px", borderRadius: 8, fontSize: 12 }}>{editorError}</div>}
            <form onSubmit={handleSaveNote} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <input className="modal-input" placeholder="Note title *" value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} autoFocus disabled={editorSaving} />
              <textarea className="modal-textarea" placeholder="Write your note body or markdown here…" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} disabled={editorSaving} />
              <input className="modal-input" placeholder="Tags (comma separated, e.g. work, ideas)" value={noteTags} onChange={(e) => setNoteTags(e.target.value)} disabled={editorSaving} />
              <label className="checkbox-row">
                <input type="checkbox" checked={noteIsPinned} onChange={(e) => setNoteIsPinned(e.target.checked)} disabled={editorSaving} style={{ accentColor: "#7864df", width: 16, height: 16 }} />
                <span>Pin this note to the top</span>
              </label>
              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setIsEditorOpen(false)} disabled={editorSaving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={editorSaving}>{editorSaving ? "Saving…" : "Save Locally"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Task Editor Modal ────────────────────────────────────────────── */}
      {isTaskModalOpen && (
        <div className="modal-overlay" onClick={() => !taskSaving && setIsTaskModalOpen(false)}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="task-editor-title" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 id="task-editor-title" className="modal-title">{editingTask ? "Edit Task" : "New Task"}</h2>
              <button type="button" className="icon-btn" aria-label="Close modal" onClick={() => setIsTaskModalOpen(false)} disabled={taskSaving}><X size={18} /></button>
            </div>
            {taskError && <div style={{ background: "#2e181c", border: "1px solid #5a282f", color: "#ff969e", padding: "8px 12px", borderRadius: 8, fontSize: 12 }}>{taskError}</div>}
            <form onSubmit={handleSaveTask} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <input className="modal-input" placeholder="Task title *" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} autoFocus disabled={taskSaving} />
              <textarea className="modal-textarea" style={{ minHeight: 75 }} placeholder="Details (optional)" value={taskDetails} onChange={(e) => setTaskDetails(e.target.value)} disabled={taskSaving} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <input className="modal-input" type="date" value={taskDueDate} onChange={(e) => setTaskDueDate(e.target.value)} disabled={taskSaving} aria-label="Due date" />
                <input className="modal-input" placeholder="Tags (comma separated)" value={taskTags} onChange={(e) => setTaskTags(e.target.value)} disabled={taskSaving} />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <small style={{ color: "#858695", fontSize: 11 }}>Checklist steps</small>
                <div className="url-row">
                  <input
                    className="modal-input"
                    placeholder="Add a checklist item…"
                    value={newStepText}
                    onChange={(e) => setNewStepText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addChecklistStep();
                      }
                    }}
                    disabled={taskSaving}
                  />
                  <button type="button" className="btn-secondary" onClick={addChecklistStep} disabled={taskSaving}>Add</button>
                </div>
                {taskChecklist.map((step) => (
                  <div key={step.id} style={{ display: "flex", alignItems: "center", gap: 8, background: "#171822", padding: "6px 10px", borderRadius: 8 }}>
                    <button
                      type="button"
                      className={`task-check ${step.done ? "checked" : ""}`}
                      style={{ width: 16, height: 16, borderRadius: 4 }}
                      onClick={() => setTaskChecklist((prev) => prev.map((s) => s.id === step.id ? { ...s, done: !s.done } : s))}
                    >
                      {step.done && <Check size={10} />}
                    </button>
                    <span style={{ flex: 1, fontSize: 12, color: step.done ? "#78798a" : "#e4e4ec", textDecoration: step.done ? "line-through" : "none" }}>
                      {step.text}
                    </span>
                    <button type="button" className="icon-btn" aria-label="Remove step" onClick={() => setTaskChecklist((prev) => prev.filter((s) => s.id !== step.id))}>
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setIsTaskModalOpen(false)} disabled={taskSaving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={taskSaving}>{taskSaving ? "Saving…" : "Save Locally"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Document Upload / Edit Modal ─────────────────────────────────── */}
      {isDocModalOpen && (
        <div className="modal-overlay" onClick={() => !docSaving && setIsDocModalOpen(false)}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="doc-editor-title" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 id="doc-editor-title" className="modal-title">{editingDoc ? "Edit Document" : "Upload Document"}</h2>
              <button type="button" className="icon-btn" aria-label="Close modal" onClick={() => setIsDocModalOpen(false)} disabled={docSaving}><X size={18} /></button>
            </div>
            {docError && <div style={{ background: "#2e181c", border: "1px solid #5a282f", color: "#ff969e", padding: "8px 12px", borderRadius: 8, fontSize: 12 }}>{docError}</div>}
            <form onSubmit={handleSaveDocument} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {!editingDoc && (
                <label className="file-drop">
                  <Upload size={20} color="#a895ff" />
                  <b>{selectedFile ? selectedFile.name : "Choose PDF, EPUB, TXT, PNG, or JPEG"}</b>
                  <small>{selectedFile ? formatFileSize(selectedFile.size) : "Max size: 50 MB · Private Supabase Storage"}</small>
                  <input type="file" accept=".pdf,.epub,.txt,.png,.jpg,.jpeg,application/pdf,application/epub+zip,text/plain,image/png,image/jpeg" style={{ display: "none" }} disabled={docSaving} onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)} />
                </label>
              )}
              <input className="modal-input" placeholder="Document title *" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} disabled={docSaving} />
              <textarea className="modal-textarea" style={{ minHeight: 80 }} placeholder="Notes or description (optional)" value={docDescription} onChange={(e) => setDocDescription(e.target.value)} disabled={docSaving} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <input className="modal-input" placeholder="Collection (e.g. Books)" value={docCollection} onChange={(e) => setDocCollection(e.target.value)} disabled={docSaving} />
                <input className="modal-input" placeholder="Tags (comma separated)" value={docTags} onChange={(e) => setDocTags(e.target.value)} disabled={docSaving} />
              </div>
              {docSaving && !editingDoc && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="progress-track"><div className="progress-fill" style={{ width: `${uploadProgress}%` }} /></div>
                  <small style={{ fontSize: 11, color: "#a895ff" }}>Uploading to private storage… {uploadProgress}%</small>
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setIsDocModalOpen(false)} disabled={docSaving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={docSaving}>{docSaving ? "Uploading…" : editingDoc ? "Save Locally" : "Upload & Save"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Document Reader Modal ────────────────────────────────────────── */}
      {readingDoc && (
        <div className="modal-overlay" onClick={() => setReadingDoc(null)}>
          <div className="modal-content" style={{ maxWidth: 880 }} role="dialog" aria-modal="true" aria-labelledby="reader-title" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <h2 id="reader-title" className="modal-title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{readingDoc.title}</h2>
              <button type="button" className="icon-btn" aria-label="Close reader" onClick={() => setReadingDoc(null)}><X size={18} /></button>
            </div>
            {readerLoading ? (
              <div className="empty-state"><p>Generating private signed URL…</p></div>
            ) : readerError ? (
              <div style={{ background: "#2e181c", border: "1px solid #5a282f", color: "#ff969e", padding: "12px", borderRadius: 8, fontSize: 12 }}>{readerError}</div>
            ) : readingUrl ? (
              readingDoc.content?.mime_type === "application/pdf" ? (
                <iframe className="pdf-frame" src={readingUrl} title={readingDoc.title} />
              ) : readingDoc.content?.mime_type?.startsWith("image/") ? (
                <img src={readingUrl} alt={readingDoc.title} style={{ maxHeight: "70vh", maxWidth: "100%", objectFit: "contain", borderRadius: 10 }} />
              ) : readingDoc.content?.mime_type === "text/plain" && readingText !== null ? (
                <pre className="text-reader">{readingText}</pre>
              ) : (
                <div className="empty-state" style={{ padding: "30px 10px" }}>
                  <BookOpen size={32} color="#8bc5ff" />
                  <p>Inline preview is not available for this format ({readingDoc.content?.mime_type || "binary"}).</p>
                </div>
              )
            ) : null}
            {readingUrl && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <small style={{ color: "#858695" }}>Private signed URL expires after 5 minutes.</small>
                <a href={readingUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}>
                  Open / Download <ExternalLink size={13} />
                </a>
              </div>
            )}

            <div className="reader-progress-panel">
              <div className="reader-progress-row">
                <strong style={{ fontSize: 12, color: "#f4f4f5", marginRight: "auto" }}>Reading Position &amp; Bookmarks</strong>
                {readingDoc.content?.reading_progress_pct !== undefined && (
                  <span className="tag-badge">{readingDoc.content.reading_progress_pct}% read</span>
                )}
              </div>
              <div className="reader-progress-row">
                <input
                  type="number"
                  min={1}
                  className="modal-input"
                  style={{ width: 100 }}
                  placeholder="Page"
                  aria-label="Current page"
                  value={readerPage}
                  onChange={(e) => setReaderPage(e.target.value)}
                />
                <input
                  type="number"
                  min={1}
                  className="modal-input"
                  style={{ width: 115 }}
                  placeholder="Total pages"
                  aria-label="Total pages"
                  value={readerTotalPages}
                  onChange={(e) => setReaderTotalPages(e.target.value)}
                />
                <input
                  className="modal-input"
                  style={{ flex: 1, minWidth: 160 }}
                  placeholder="Reading note (optional)"
                  aria-label="Reading note"
                  value={readerNote}
                  onChange={(e) => setReaderNote(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-primary"
                  disabled={savingReadingProgress}
                  onClick={() => handleSaveReadingProgress()}
                >
                  {savingReadingProgress ? "Saving…" : "Save Progress"}
                </button>
              </div>
              <div className="reader-progress-row">
                <input
                  className="modal-input"
                  style={{ flex: 1, minWidth: 160 }}
                  placeholder="Bookmark label (e.g. Chapter 3 summary)"
                  aria-label="New reading bookmark label"
                  value={newReaderBmLabel}
                  onChange={(e) => setNewReaderBmLabel(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={savingReadingProgress}
                  onClick={handleAddReaderBookmark}
                >
                  + Add bookmark
                </button>
              </div>
              {readerBookmarks.length > 0 && (
                <div className="note-tags">
                  {readerBookmarks.map((bm) => (
                    <span key={bm.id} className="tag-badge" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span>{bm.label}{bm.page ? ` (p.${bm.page})` : ""}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${bm.label}`}
                        onClick={() => {
                          const next = readerBookmarks.filter((b) => b.id !== bm.id);
                          setReaderBookmarks(next);
                          handleSaveReadingProgress(next);
                        }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ─── Bookmark / YouTube Modal ─────────────────────────────────────── */}
      {isLinkModalOpen && (
        <div className="modal-overlay" onClick={() => !linkSaving && setIsLinkModalOpen(false)}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="link-editor-title" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 id="link-editor-title" className="modal-title">{editingLink ? `Edit ${linkKind === "youtube" ? "Video" : "Bookmark"}` : linkKind === "youtube" ? "Save YouTube Video" : "Save Bookmark"}</h2>
              <button type="button" className="icon-btn" aria-label="Close modal" onClick={() => setIsLinkModalOpen(false)} disabled={linkSaving}><X size={18} /></button>
            </div>
            {linkError && <div style={{ background: "#2e181c", border: "1px solid #5a282f", color: "#ff969e", padding: "8px 12px", borderRadius: 8, fontSize: 12 }}>{linkError}</div>}
            <form onSubmit={handleSaveLink} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="url-row">
                <input className="modal-input" placeholder={linkKind === "youtube" ? "https://www.youtube.com/watch?v=..." : "https://example.com"} value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} autoFocus disabled={linkSaving} />
                <button type="button" className="btn-secondary" style={{ whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: 6 }} onClick={handleFetchMetadata} disabled={fetchingMeta || linkSaving}>
                  <Sparkles size={13} />{fetchingMeta ? "Fetching…" : "Fetch info"}
                </button>
              </div>
              <input className="modal-input" placeholder="Title (optional — defaults from page or domain)" value={linkTitle} onChange={(e) => setLinkTitle(e.target.value)} disabled={linkSaving} />
              <textarea className="modal-textarea" style={{ minHeight: 85 }} placeholder="Description or notes (optional)" value={linkDescription} onChange={(e) => setLinkDescription(e.target.value)} disabled={linkSaving} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <input className="modal-input" placeholder="Collection (e.g. AI / ML)" value={linkCollection} onChange={(e) => setLinkCollection(e.target.value)} disabled={linkSaving} />
                <input className="modal-input" placeholder="Tags (comma separated)" value={linkTags} onChange={(e) => setLinkTags(e.target.value)} disabled={linkSaving} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setIsLinkModalOpen(false)} disabled={linkSaving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={linkSaving}>{linkSaving ? "Saving…" : "Save Locally"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── Official YouTube Embedded Player Modal ────────────────────────── */}
      {playingVideo && (
        <div className="modal-overlay" onClick={() => setPlayingVideo(null)}>
          <div className="modal-content" style={{ maxWidth: 760 }} role="dialog" aria-modal="true" aria-labelledby="player-title" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <h2 id="player-title" className="modal-title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{playingVideo.title}</h2>
              <button type="button" className="icon-btn" aria-label="Close player" onClick={() => setPlayingVideo(null)}><X size={18} /></button>
            </div>
            {playingVideo.content?.embed_url ? (
              <iframe className="video-player-frame" src={playingVideo.content.embed_url} title={playingVideo.title} allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
            ) : (
              <p style={{ color: "#858695", fontSize: 13 }}>Embedded preview unavailable for this video.</p>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <small style={{ color: "#858695" }}>If video playback is restricted by the uploader, open it directly on YouTube.</small>
              {playingVideo.url && parseAndValidateHttpUrl(playingVideo.url) && (
                <a href={parseAndValidateHttpUrl(playingVideo.url)!} target="_blank" rel="noopener noreferrer" className="btn-secondary" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}>
                  Open on YouTube <ExternalLink size={13} />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ─── Conflict Resolution Modal ─────────────────────────────────────── */}
      {activeConflict && (
        <div className="modal-overlay" onClick={() => !resolvingConflict && setActiveConflict(null)}>
          <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="conflict-title" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 id="conflict-title" className="modal-title">Resolve Sync Conflict</h2>
              <button type="button" className="icon-btn" aria-label="Close conflict modal" onClick={() => setActiveConflict(null)} disabled={resolvingConflict}><X size={18} /></button>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: "#9c9db2" }}>This item was modified on another device while you had local edits. Choose which version to keep.</p>
            <div className="conflict-grid">
              <div className="conflict-box">
                <h4>Your Local Version (base rev {activeConflict.localRevision ?? 0})</h4>
                <strong>{activeConflict.operation === "delete" ? "(Deleted locally)" : activeConflict.localItem?.title || "Untitled"}</strong>
                <p>{activeConflict.operation === "delete" ? "You deleted this item locally." : ((activeConflict.localItem?.content as { body?: string } | undefined)?.body || activeConflict.localItem?.url || activeConflict.localItem?.description || "No details")}</p>
              </div>
              <div className="conflict-box">
                <h4>Server Version (rev {activeConflict.remoteRevision})</h4>
                <strong>{activeConflict.remoteItem?.deleted_at ? "(Deleted on server)" : activeConflict.remoteItem?.title || "(Missing on server)"}</strong>
                <p>{activeConflict.remoteItem?.deleted_at ? "This item was deleted on another device." : ((activeConflict.remoteItem?.content as { body?: string } | undefined)?.body || activeConflict.remoteItem?.url || activeConflict.remoteItem?.description || "No details")}</p>
              </div>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-secondary" disabled={resolvingConflict} onClick={() => handleResolveConflict("keep_remote")}>Keep Server Version</button>
              <button type="button" className="btn-primary" disabled={resolvingConflict} onClick={() => handleResolveConflict("keep_local")}>Keep Mine (Queue for Sync)</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
