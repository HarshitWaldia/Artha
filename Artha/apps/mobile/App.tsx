import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  SafeAreaView, ScrollView, StatusBar, StyleSheet, Text,
  TextInput, TouchableOpacity, View, KeyboardAvoidingView, Platform,
  Alert, Modal, FlatList, ActivityIndicator, Image, Linking,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import {
  BookOpen, Bookmark, CheckSquare, Cloud, FileText, Grid2X2,
  RefreshCw, Youtube, LogOut, Plus, Trash2, Edit2, Pin, PinOff,
  Search, ArrowLeft, X, AlertTriangle, ExternalLink, Sparkles, Upload, Eye, Check, Settings
} from "lucide-react-native";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { notesSyncEngine } from "./lib/notes";
import { UtilitiesModal } from "./components/UtilitiesModal";
import { SettingsModal } from "./components/SettingsModal";
import {
  createDocumentReadUrl,
  deleteStoredDocument,
  uploadPrivateDocument,
  type PickedAsset,
} from "./lib/storage";
import {
  collectWorkspaceTags,
  extractYouTubeInfo,
  formatFileSize,
  generateUuid,
  getHostnameLabel,
  parseAndValidateHttpUrl,
  searchWorkspaceItems,
  validateDocumentFile,
  type ArthaItem,
  type DocumentItem,
  type ItemType,
  type NoteItem,
  type SavedLinkItem,
  type SyncConflict,
  type SyncStatus,
  type TaskChecklistItem,
  type TaskItem,
} from "@artha/shared";

const defaultCards = [
  { title: "Notes", subtitle: "Capture your thoughts", icon: FileText, color: "#b5a3ff" },
  { title: "Library", subtitle: "PDFs & documents", icon: BookOpen, color: "#8bc5ff" },
  { title: "YouTube", subtitle: "Saved videos", icon: Youtube, color: "#ff969e" },
  { title: "Bookmarks", subtitle: "Useful websites", icon: Bookmark, color: "#8ed8ad" },
  { title: "Tasks", subtitle: "Checklists & to-dos", icon: CheckSquare, color: "#f1c27d" },
  { title: "Utilities", subtitle: "Calc, Pomodoro, QR, Color", icon: Grid2X2, color: "#d2a8ff" },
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

async function openExternalUrl(raw?: string | null) {
  if (!raw) return;
  const valid = parseAndValidateHttpUrl(raw);
  if (!valid) {
    Alert.alert("Invalid URL", "Only http:// and https:// links can be opened.");
    return;
  }
  try {
    const supported = await Linking.canOpenURL(valid);
    if (!supported) {
      Alert.alert("Cannot open link", valid);
      return;
    }
    await Linking.openURL(valid);
  } catch {
    Alert.alert("Error", "Could not open link in browser.");
  }
}

function AuthScreen() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!email || !password) { setError("Email and password are required."); return; }
    setLoading(true);
    if (mode === "signup") {
      const { error } = await supabase.auth.signUp({ email, password });
      if (error) setError(error.message);
      else Alert.alert("Check your email", "We sent a confirmation link to " + email);
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setError(error.message);
    }
    setLoading(false);
  }

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.authContainer} keyboardShouldPersistTaps="handled">
          <View style={s.authLogo}><Text style={s.authLogoText}>A</Text></View>
          <Text style={s.authBrand}>Artha</Text>
          <Text style={s.authTitle}>{mode === "signin" ? "Welcome back" : "Create account"}</Text>
          <Text style={s.authSub}>{mode === "signin" ? "Sign in to your workspace" : "Start your personal workspace"}</Text>
          <TextInput style={s.input} placeholder="Email" placeholderTextColor="#555" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
          <TextInput style={s.input} placeholder="Password" placeholderTextColor="#555" value={password} onChangeText={setPassword} secureTextEntry autoComplete={mode === "signup" ? "new-password" : "current-password"} />
          {error ? <Text style={s.errorText}>{error}</Text> : null}
          <TouchableOpacity style={s.authBtn} onPress={submit} disabled={loading}>
            <Text style={s.authBtnText}>{loading ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(null); }}>
            <Text style={s.switchText}>
              {mode === "signin" ? "No account? " : "Already have one? "}
              <Text style={{ color: "#a895ff" }}>{mode === "signin" ? "Sign up" : "Sign in"}</Text>
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Dashboard({ session }: { session: Session }) {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [bookmarks, setBookmarks] = useState<SavedLinkItem[]>([]);
  const [youtubeItems, setYoutubeItems] = useState<SavedLinkItem[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("not_synced");
  const [syncError, setSyncError] = useState<string | null>(null);
  const [localLoading, setLocalLoading] = useState(true);

  const [isNotesViewOpen, setIsNotesViewOpen] = useState(false);
  const [isLibraryViewOpen, setIsLibraryViewOpen] = useState(false);
  const [isTasksViewOpen, setIsTasksViewOpen] = useState(false);
  const [isSearchViewOpen, setIsSearchViewOpen] = useState(false);
  const [isUtilitiesOpen, setIsUtilitiesOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [linksModalKind, setLinksModalKind] = useState<"youtube" | "bookmark" | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCollection, setSelectedCollection] = useState("All");
  const [taskStatusFilter, setTaskStatusFilter] = useState<"all" | "open" | "done">("all");
  const [globalTypeFilter, setGlobalTypeFilter] = useState<ItemType | "all">("all");
  const [globalTagFilter, setGlobalTagFilter] = useState<string | null>(null);

  // Note Editor Modal state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const [bodyInput, setBodyInput] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [isPinnedInput, setIsPinnedInput] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  // Task Editor Modal state
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDetails, setTaskDetails] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [taskTags, setTaskTags] = useState("");
  const [taskChecklist, setTaskChecklist] = useState<TaskChecklistItem[]>([]);
  const [newStepText, setNewStepText] = useState("");
  const [savingTask, setSavingTask] = useState(false);

  // Link / YouTube Editor Modal state
  const [linkEditorKind, setLinkEditorKind] = useState<"youtube" | "bookmark" | null>(null);
  const [editingLink, setEditingLink] = useState<SavedLinkItem | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkTitle, setLinkTitle] = useState("");
  const [linkDesc, setLinkDesc] = useState("");
  const [linkCollection, setLinkCollection] = useState("");
  const [linkTags, setLinkTags] = useState("");
  const [linkThumbnail, setLinkThumbnail] = useState<string | null>(null);
  const [linkChannel, setLinkChannel] = useState("");
  const [fetchingMeta, setFetchingMeta] = useState(false);
  const [savingLink, setSavingLink] = useState(false);

  // Document Upload / Edit Modal state
  const [isDocModalOpen, setIsDocModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<DocumentItem | null>(null);
  const [pickedAsset, setPickedAsset] = useState<PickedAsset | null>(null);
  const [pendingDocId, setPendingDocId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState("");
  const [docDesc, setDocDesc] = useState("");
  const [docCollection, setDocCollection] = useState("");
  const [docTags, setDocTags] = useState("");
  const [docReadPage, setDocReadPage] = useState("");
  const [docTotalPages, setDocTotalPages] = useState("");
  const [docReadNote, setDocReadNote] = useState("");
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [savingDoc, setSavingDoc] = useState(false);

  // Conflict Modal state
  const [activeConflict, setActiveConflict] = useState<SyncConflict | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);

  const refreshLocalState = useCallback(async () => {
    try {
      const state = await notesSyncEngine.getState(session.user.id);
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
      setSyncError(err instanceof Error ? err.message : "Failed to load local workspace");
    } finally {
      setLocalLoading(false);
    }
  }, [session.user.id]);

  useEffect(() => {
    refreshLocalState();
  }, [refreshLocalState]);

  const allActiveItems = useMemo<ArthaItem[]>(
    () => [...notes, ...documents, ...youtubeItems, ...bookmarks, ...tasks],
    [notes, documents, youtubeItems, bookmarks, tasks]
  );

  const workspaceTags = useMemo(
    () => collectWorkspaceTags(allActiveItems),
    [allActiveItems]
  );

  const searchResults = useMemo(
    () =>
      searchWorkspaceItems(allActiveItems, searchQuery, {
        type: globalTypeFilter,
        tag: globalTagFilter,
      }),
    [allActiveItems, searchQuery, globalTypeFilter, globalTagFilter]
  );

  async function sync() {
    if (syncStatus === "syncing") return;
    setSyncStatus("syncing");
    setSyncError(null);
    try {
      const result = await notesSyncEngine.sync(session.user.id);
      await refreshLocalState();
      if (result.conflicts.length > 0) {
        setActiveConflict(result.conflicts[0]);
      }
    } catch (err: unknown) {
      setSyncStatus("sync_failed");
      setSyncError(err instanceof Error ? err.message : "Sync failed. Local changes are safe.");
    }
  }

  async function handleResolveConflict(choice: "keep_local" | "keep_remote") {
    if (!activeConflict) return;
    setResolvingConflict(true);
    try {
      const nextState = await notesSyncEngine.resolveConflictChoice(
        session.user.id,
        activeConflict.itemId,
        choice
      );
      await refreshLocalState();
      setActiveConflict(nextState.conflicts[0] ?? null);
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to resolve conflict");
    } finally {
      setResolvingConflict(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
  }

  // ─── Note Handlers ─────────────────────────────────────────────────────────
  const openNewNote = () => {
    setEditingNote(null);
    setTitleInput("");
    setBodyInput("");
    setTagsInput("");
    setIsPinnedInput(false);
    setIsEditorOpen(true);
  };

  const openEditNote = (note: NoteItem) => {
    setEditingNote(note);
    setTitleInput(note.title);
    setBodyInput(note.content?.body || "");
    setTagsInput((note.tags || []).join(", "));
    setIsPinnedInput(Boolean(note.content?.is_pinned));
    setIsEditorOpen(true);
  };

  const saveNote = async () => {
    if (!titleInput.trim()) {
      Alert.alert("Validation", "Title cannot be empty");
      return;
    }
    setSavingNote(true);
    const tags = tagsInput.split(",").map((t) => t.trim()).filter(Boolean);
    try {
      if (editingNote) {
        await notesSyncEngine.updateLocalNote(session.user.id, editingNote.id, {
          title: titleInput.trim(),
          body: bodyInput,
          tags,
          is_pinned: isPinnedInput,
        });
      } else {
        await notesSyncEngine.createLocalNote(session.user.id, {
          title: titleInput.trim(),
          body: bodyInput,
          tags,
          is_pinned: isPinnedInput,
        });
      }
      await refreshLocalState();
      setIsEditorOpen(false);
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to save note locally");
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteItem = (item: ArthaItem, label: string) => {
    Alert.alert(`Delete ${label}`, `Are you sure you want to delete "${item.title}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            if (item.type === "document" && item.storage_path) {
              try { await deleteStoredDocument(item.storage_path); } catch {}
            }
            await notesSyncEngine.deleteLocalItem(session.user.id, item.id);
            await refreshLocalState();
          } catch (err: unknown) {
            Alert.alert("Error", err instanceof Error ? err.message : `Failed to delete ${label}`);
          }
        },
      },
    ]);
  };

  const handleTogglePin = async (note: NoteItem) => {
    try {
      await notesSyncEngine.updateLocalNote(session.user.id, note.id, {
        is_pinned: !note.content?.is_pinned,
      });
      await refreshLocalState();
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to pin note");
    }
  };

  // ─── Task Handlers ─────────────────────────────────────────────────────────
  const openNewTask = () => {
    setEditingTask(null);
    setTaskTitle("");
    setTaskDetails("");
    setTaskDue("");
    setTaskTags("");
    setTaskChecklist([]);
    setNewStepText("");
    setIsTaskModalOpen(true);
  };

  const openEditTask = (task: TaskItem) => {
    setEditingTask(task);
    setTaskTitle(task.title);
    setTaskDetails(task.description || "");
    setTaskDue(task.content?.due_date || "");
    setTaskTags((task.tags || []).join(", "));
    setTaskChecklist(Array.isArray(task.content?.checklist) ? task.content.checklist : []);
    setNewStepText("");
    setIsTaskModalOpen(true);
  };

  const addChecklistStep = () => {
    const trimmed = newStepText.trim();
    if (!trimmed) return;
    setTaskChecklist((prev) => [...prev, { id: generateUuid(), text: trimmed, done: false }]);
    setNewStepText("");
  };

  const saveTask = async () => {
    if (!taskTitle.trim()) {
      Alert.alert("Validation", "Task title cannot be empty.");
      return;
    }
    setSavingTask(true);
    const tags = taskTags.split(",").map((t) => t.trim()).filter(Boolean);
    try {
      if (editingTask) {
        await notesSyncEngine.updateLocalTask(session.user.id, editingTask.id, {
          title: taskTitle.trim(),
          details: taskDetails.trim() || null,
          due_date: taskDue.trim() || null,
          checklist: taskChecklist,
          tags,
        });
      } else {
        await notesSyncEngine.createLocalTask(session.user.id, {
          title: taskTitle.trim(),
          details: taskDetails.trim() || undefined,
          completed: false,
          due_date: taskDue.trim() || null,
          checklist: taskChecklist,
          tags,
        });
      }
      await refreshLocalState();
      setIsTaskModalOpen(false);
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to save task");
    } finally {
      setSavingTask(false);
    }
  };

  const toggleTaskDone = async (task: TaskItem) => {
    try {
      await notesSyncEngine.updateLocalTask(session.user.id, task.id, {
        completed: !task.content?.completed,
      });
      await refreshLocalState();
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to update task");
    }
  };

  const toggleChecklistStep = async (task: TaskItem, stepId: string) => {
    const current = Array.isArray(task.content?.checklist) ? task.content.checklist : [];
    const nextChecklist = current.map((step) =>
      step.id === stepId ? { ...step, done: !step.done } : step
    );
    try {
      await notesSyncEngine.updateLocalTask(session.user.id, task.id, {
        checklist: nextChecklist,
      });
      await refreshLocalState();
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to update checklist");
    }
  };

  // ─── Document Handlers ─────────────────────────────────────────────────────
  const openUploadDoc = () => {
    setEditingDoc(null);
    setPickedAsset(null);
    setPendingDocId(null);
    setDocTitle("");
    setDocDesc("");
    setDocCollection("");
    setDocTags("");
    setDocReadPage("");
    setDocTotalPages("");
    setDocReadNote("");
    setUploadStage(null);
    setIsDocModalOpen(true);
  };

  const openEditDoc = (doc: DocumentItem) => {
    setEditingDoc(doc);
    setPickedAsset(null);
    setPendingDocId(null);
    setDocTitle(doc.title);
    setDocDesc(doc.description || "");
    setDocCollection(doc.content?.collection || "");
    setDocTags((doc.tags || []).join(", "));
    setDocReadPage(doc.content?.reading_page ? String(doc.content.reading_page) : "");
    setDocTotalPages(doc.content?.total_pages ? String(doc.content.total_pages) : "");
    setDocReadNote(doc.content?.reading_note || "");
    setUploadStage(null);
    setIsDocModalOpen(true);
  };

  const pickFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "application/epub+zip", "text/plain", "image/png", "image/jpeg"],
        copyToCacheDirectory: true,
      });
      if (res.canceled || !res.assets?.length) return;
      const asset = res.assets[0];
      const check = validateDocumentFile({
        name: asset.name,
        mimeType: asset.mimeType,
        sizeBytes: asset.size ?? undefined,
      });
      if (!check.ok) {
        Alert.alert("Unsupported file", check.error);
        return;
      }
      setPickedAsset({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType, size: asset.size });
      setPendingDocId(generateUuid());
      if (!docTitle.trim()) setDocTitle(asset.name.replace(/\.[^.]+$/, ""));
    } catch {
      Alert.alert("Error", "Could not open document picker.");
    }
  };

  const saveDocument = async () => {
    const tags = docTags.split(",").map((t) => t.trim()).filter(Boolean);
    if (editingDoc) {
      if (!docTitle.trim()) { Alert.alert("Validation", "Title is required."); return; }
      setSavingDoc(true);
      try {
        const pageNum = docReadPage.trim() ? Math.max(1, parseInt(docReadPage, 10)) : null;
        const totalNum = docTotalPages.trim() ? Math.max(1, parseInt(docTotalPages, 10)) : null;
        await notesSyncEngine.updateLocalDocument(session.user.id, editingDoc.id, {
          title: docTitle.trim(),
          description: docDesc.trim() || null,
          collection: docCollection.trim() || null,
          tags,
          reading_page: pageNum && Number.isFinite(pageNum) ? pageNum : null,
          total_pages: totalNum && Number.isFinite(totalNum) ? totalNum : null,
          reading_note: docReadNote.trim() || null,
        });
        await refreshLocalState();
        setIsDocModalOpen(false);
      } catch (err: unknown) {
        Alert.alert("Error", err instanceof Error ? err.message : "Failed to update document");
      } finally {
        setSavingDoc(false);
      }
      return;
    }

    if (!pickedAsset) { Alert.alert("File required", "Please select a PDF, EPUB, TXT, or image file."); return; }
    const docId = pendingDocId ?? generateUuid();
    setPendingDocId(docId);
    setSavingDoc(true);
    setUploadStage("Preparing upload…");

    try {
      const uploaded = await uploadPrivateDocument(session.user.id, pickedAsset, {
        documentId: docId,
        onStage: setUploadStage,
      });
      await notesSyncEngine.createLocalDocument(session.user.id, {
        id: uploaded.documentId,
        title: docTitle.trim() || uploaded.sanitizedName,
        storage_path: uploaded.storagePath,
        original_file_name: uploaded.sanitizedName,
        mime_type: uploaded.mimeType,
        file_size: uploaded.fileSize,
        storage_provider: "supabase",
        collection: docCollection.trim() || undefined,
        tags,
        description: docDesc.trim() || undefined,
      });
      await refreshLocalState();
      setIsDocModalOpen(false);
    } catch (err: unknown) {
      Alert.alert("Upload failed", err instanceof Error ? err.message : "Could not upload document.");
    } finally {
      setSavingDoc(false);
      setUploadStage(null);
    }
  };

  const openDocument = async (doc: DocumentItem) => {
    if (!doc.storage_path) { Alert.alert("Missing file", "No storage path found for this document."); return; }
    try {
      const signed = await createDocumentReadUrl(doc.storage_path);
      await openExternalUrl(signed);
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Could not generate private read link.");
    }
  };

  // ─── Bookmark & YouTube Handlers ───────────────────────────────────────────
  const openNewLink = (kind: "youtube" | "bookmark") => {
    setEditingLink(null);
    setLinkEditorKind(kind);
    setLinkUrl("");
    setLinkTitle("");
    setLinkDesc("");
    setLinkCollection("");
    setLinkTags("");
    setLinkThumbnail(null);
    setLinkChannel("");
  };

  const openEditLink = (item: SavedLinkItem) => {
    setEditingLink(item);
    setLinkEditorKind(item.type);
    setLinkUrl(item.url || "");
    setLinkTitle(item.title);
    setLinkDesc(item.description || "");
    setLinkCollection(item.content?.collection || "");
    setLinkTags((item.tags || []).join(", "));
    setLinkThumbnail(item.content?.thumbnail_url || null);
    setLinkChannel(item.content?.channel_name || "");
  };

  const fetchYouTubeMeta = async () => {
    const valid = parseAndValidateHttpUrl(linkUrl);
    if (!valid) { Alert.alert("Invalid URL", "Please enter a valid http:// or https:// URL."); return; }
    const yt = extractYouTubeInfo(valid);
    if (!yt) { Alert.alert("Metadata", "Automatic lookup on mobile supports YouTube links."); return; }

    setFetchingMeta(true);
    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(yt.normalizedUrl)}&format=json`;
      const res = await fetch(oembedUrl);
      if (res.ok) {
        const json = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
        if (json.title && !linkTitle.trim()) setLinkTitle(json.title);
        if (json.author_name) setLinkChannel(json.author_name);
        setLinkThumbnail(json.thumbnail_url || yt.thumbnailUrl);
      } else {
        setLinkThumbnail(yt.thumbnailUrl);
      }
    } catch {
      setLinkThumbnail(yt.thumbnailUrl);
      Alert.alert("Lookup failed", "You can still enter a title and save manually.");
    } finally {
      setFetchingMeta(false);
    }
  };

  const saveLink = async () => {
    if (!linkEditorKind) return;
    const validUrl = parseAndValidateHttpUrl(linkUrl);
    if (!validUrl) { Alert.alert("Validation", "Please enter a valid http:// or https:// URL"); return; }
    setSavingLink(true);
    const tags = linkTags.split(",").map((t) => t.trim()).filter(Boolean);
    try {
      if (editingLink) {
        await notesSyncEngine.updateLocalLink(session.user.id, editingLink.id, {
          url: validUrl,
          title: linkTitle.trim() || getHostnameLabel(validUrl) || "Saved link",
          description: linkDesc.trim() || null,
          collection: linkCollection.trim() || null,
          tags,
          thumbnail_url: linkThumbnail,
          channel_name: linkChannel.trim() || null,
        });
      } else {
        await notesSyncEngine.createLocalLink(session.user.id, {
          url: validUrl,
          kind: linkEditorKind,
          title: linkTitle.trim() || undefined,
          description: linkDesc.trim() || undefined,
          collection: linkCollection.trim() || undefined,
          tags,
          thumbnail_url: linkThumbnail,
          channel_name: linkChannel.trim() || undefined,
        });
      }
      await refreshLocalState();
      setLinkEditorKind(null);
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to save link locally");
    } finally {
      setSavingLink(false);
    }
  };

  const openSearchResult = (item: ArthaItem) => {
    setIsSearchViewOpen(false);
    if (item.type === "note") openEditNote(item as NoteItem);
    else if (item.type === "task") openEditTask(item as TaskItem);
    else if (item.type === "document") openDocument(item as DocumentItem);
    else if (item.type === "youtube") openExternalUrl(item.url);
    else openEditLink(item as SavedLinkItem);
  };

  // ─── Filters ───────────────────────────────────────────────────────────────
  const filteredNotes = notes.filter((n) => {
    const q = searchQuery.toLowerCase();
    return n.title.toLowerCase().includes(q) || (n.content?.body || "").toLowerCase().includes(q) || (n.tags || []).some((t) => t.toLowerCase().includes(q));
  });

  const docCollections = Array.from(new Set(documents.map((d) => d.content?.collection).filter(Boolean) as string[]));
  const filteredDocs = documents.filter((doc) => {
    if (selectedCollection !== "All" && doc.content?.collection !== selectedCollection) return false;
    const q = searchQuery.toLowerCase();
    if (!q) return true;
    return doc.title.toLowerCase().includes(q) || (doc.content?.original_file_name || "").toLowerCase().includes(q) || (doc.description || "").toLowerCase().includes(q) || (doc.tags || []).some((t) => t.toLowerCase().includes(q));
  });

  const filteredTasks = tasks.filter((t) => {
    const done = Boolean(t.content?.completed);
    if (taskStatusFilter === "open" && done) return false;
    if (taskStatusFilter === "done" && !done) return false;
    const q = searchQuery.toLowerCase();
    if (!q) return true;
    const stepsText = (t.content?.checklist || []).map((st) => st.text).join(" ").toLowerCase();
    return t.title.toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q) || stepsText.includes(q) || (t.tags || []).some((tg) => tg.toLowerCase().includes(q));
  });

  const currentLinks = linksModalKind === "youtube" ? youtubeItems : bookmarks;
  const linkCollections = Array.from(new Set(currentLinks.map((x) => x.content?.collection).filter(Boolean) as string[]));
  const filteredLinks = currentLinks.filter((item) => {
    if (selectedCollection !== "All" && item.content?.collection !== selectedCollection) return false;
    const q = searchQuery.toLowerCase();
    if (!q) return true;
    return item.title.toLowerCase().includes(q) || (item.description || "").toLowerCase().includes(q) || (item.url || "").toLowerCase().includes(q) || (item.content?.collection || "").toLowerCase().includes(q) || (item.tags || []).some((t) => t.toLowerCase().includes(q));
  });

  const openTasksCount = tasks.filter((t) => !t.content?.completed).length;
  const initials = session.user.email?.[0]?.toUpperCase() ?? "?";
  const syncLabel = formatSyncLabel(syncStatus, pendingCount, conflicts.length);

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={s.container}>
        <View style={s.header}>
          <View style={s.logo}><Text style={s.logoText}>A</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={s.brand}>Artha</Text>
            <Text style={s.sub}>YOUR PERSONAL WORKSPACE</Text>
          </View>
          <TouchableOpacity style={s.syncBtn} onPress={sync} disabled={syncStatus === "syncing"}>
            <RefreshCw size={14} color="#fff" />
            <Text style={s.syncText}>{syncStatus === "syncing" ? "Syncing" : syncStatus === "sync_failed" ? "Retry" : "Sync Now"}</Text>
          </TouchableOpacity>
        </View>

        <View style={s.userRow}>
          <View style={s.avatar}><Text style={s.avatarText}>{initials}</Text></View>
          <Text style={s.userEmail} numberOfLines={1}>{session.user.email}</Text>
          <TouchableOpacity onPress={() => setIsSettingsOpen(true)} style={s.signOutBtn} accessibilityLabel="Settings">
            <Settings size={16} color="#a895ff" />
          </TouchableOpacity>
          <TouchableOpacity onPress={signOut} style={s.signOutBtn} accessibilityLabel="Sign out">
            <LogOut size={16} color="#858695" />
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={s.globalSearchTrigger}
          onPress={() => {
            setSearchQuery("");
            setGlobalTypeFilter("all");
            setGlobalTagFilter(null);
            setIsSearchViewOpen(true);
          }}
        >
          <Search size={15} color="#858695" />
          <Text style={{ color: "#858695", fontSize: 12, flex: 1 }}>
            Search workspace ({allActiveItems.length} items)…
          </Text>
        </TouchableOpacity>

        {syncError ? (
          <View style={s.errorBanner}>
            <Text style={s.errorBannerText}>{syncError}</Text>
            <TouchableOpacity onPress={sync}><Text style={s.retryText}>Retry</Text></TouchableOpacity>
          </View>
        ) : null}

        {conflicts.length > 0 ? (
          <TouchableOpacity style={s.conflictBanner} onPress={() => setActiveConflict(conflicts[0])}>
            <AlertTriangle size={16} color="#f1c27d" />
            <Text style={s.conflictBannerText}>{conflicts.length} sync conflict{conflicts.length === 1 ? "" : "s"} — tap to resolve</Text>
          </TouchableOpacity>
        ) : null}

        <Text style={s.eyebrow}>A LITTLE SPACE FOR EVERYTHING</Text>
        <Text style={s.title}>Everything you save,{"\n"}<Text style={{ color: "#aa99ff" }}>all in one place.</Text></Text>
        <Text style={s.description}>Ideas, books, videos, tasks, and useful links — together.</Text>

        <View style={s.section}>
          <Text style={s.sectionTitle}>Your workspace</Text>
          <Text style={s.muted}>{notes.length} notes · {documents.length} files · {openTasksCount} open tasks</Text>
        </View>

        <View style={s.grid}>
          {defaultCards.map(({ title, subtitle, icon: Icon, color }) => {
            const cardSub =
              title === "Notes" ? `${notes.length} saved`
                : title === "Library" ? `${documents.length} saved`
                : title === "YouTube" ? `${youtubeItems.length} saved`
                : title === "Bookmarks" ? `${bookmarks.length} saved`
                : title === "Tasks" ? `${openTasksCount} open · ${tasks.length} total`
                : subtitle;

            return (
              <TouchableOpacity
                key={title}
                style={s.card}
                onPress={() => {
                  setSearchQuery("");
                  setSelectedCollection("All");
                  if (title === "Notes") setIsNotesViewOpen(true);
                  else if (title === "Library") setIsLibraryViewOpen(true);
                  else if (title === "Tasks") setIsTasksViewOpen(true);
                  else if (title === "YouTube") setLinksModalKind("youtube");
                  else if (title === "Bookmarks") setLinksModalKind("bookmark");
                  else setIsUtilitiesOpen(true);
                }}
              >
                <View style={[s.iconBox, { backgroundColor: color + "20" }]}><Icon size={21} color={color} /></View>
                <Text style={s.cardTitle}>{title}</Text>
                <Text style={s.cardSub}>{cardSub}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={s.quickRow}>
          <TouchableOpacity style={s.quickAddBtn} onPress={openNewNote}><Plus size={14} color="#fff" /><Text style={s.quickAddText}>Note</Text></TouchableOpacity>
          <TouchableOpacity style={s.quickAddBtn} onPress={openNewTask}><CheckSquare size={14} color="#f1c27d" /><Text style={s.quickAddText}>Task</Text></TouchableOpacity>
          <TouchableOpacity style={s.quickAddBtn} onPress={openUploadDoc}><Upload size={14} color="#8bc5ff" /><Text style={s.quickAddText}>File</Text></TouchableOpacity>
          <TouchableOpacity style={s.quickAddBtn} onPress={() => openNewLink("youtube")}><Youtube size={14} color="#ff969e" /><Text style={s.quickAddText}>Video</Text></TouchableOpacity>
          <TouchableOpacity style={s.quickAddBtn} onPress={() => openNewLink("bookmark")}><Bookmark size={14} color="#8ed8ad" /><Text style={s.quickAddText}>Link</Text></TouchableOpacity>
        </View>

        <View style={s.syncCard}>
          <View style={s.cloud}><Cloud size={20} color="#b5a3ff" /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.syncHeading}>Manual Sync · {syncLabel}</Text>
            <Text style={s.syncDesc}>
              {lastSyncedAt
                ? `Last synced ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                : "Edits stay local until you press Sync Now."}
            </Text>
          </View>
        </View>

        <Text style={s.footer}>ARTHA · FIND MEANING IN EVERYTHING</Text>
      </ScrollView>

      {/* ─── Global Search Modal ──────────────────────────────────────────── */}
      <Modal visible={isSearchViewOpen} animationType="slide">
        <SafeAreaView style={s.safe}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => setIsSearchViewOpen(false)} style={s.iconButton}><ArrowLeft size={20} color="#f4f4f5" /></TouchableOpacity>
            <Text style={s.modalHeaderTitle}>Search Workspace</Text>
            <View style={{ width: 32 }} />
          </View>
          <View style={s.searchBox}>
            <Search size={16} color="#777" />
            <TextInput style={s.searchInput} placeholder="Search notes, files, videos, links, tasks, tags…" placeholderTextColor="#666" value={searchQuery} onChangeText={setSearchQuery} autoFocus />
            {searchQuery ? <TouchableOpacity onPress={() => setSearchQuery("")}><X size={15} color="#777" /></TouchableOpacity> : null}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 40 }} contentContainerStyle={s.chipsScroll}>
            {(
              [["all", "All"], ["note", "Notes"], ["document", "Library"], ["youtube", "YouTube"], ["bookmark", "Bookmarks"], ["task", "Tasks"]] as const
            ).map(([k, label]) => (
              <TouchableOpacity key={k} style={[s.chip, globalTypeFilter === k && s.chipActive]} onPress={() => setGlobalTypeFilter(k)}>
                <Text style={[s.chipText, globalTypeFilter === k && s.chipTextActive]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          {workspaceTags.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 40 }} contentContainerStyle={s.chipsScroll}>
              {workspaceTags.slice(0, 12).map(({ tag, count }) => (
                <TouchableOpacity key={tag} style={[s.chip, globalTagFilter === tag && s.chipActive]} onPress={() => setGlobalTagFilter(globalTagFilter === tag ? null : tag)}>
                  <Text style={[s.chipText, globalTagFilter === tag && s.chipTextActive]}>#{tag} ({count})</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
          {searchResults.length === 0 ? (
            <View style={s.centerBox}><Search size={40} color="#454659" /><Text style={s.emptyTitle}>No matching items</Text></View>
          ) : (
            <FlatList
              data={searchResults}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item }) => (
                <TouchableOpacity style={s.noteItem} onPress={() => openSearchResult(item)}>
                  <View style={s.noteTopRow}>
                    <Text style={s.noteItemTitle} numberOfLines={1}>{item.title}</Text>
                    <View style={s.tagBadge}><Text style={s.tagText}>{item.type.toUpperCase()}</Text></View>
                  </View>
                  {item.description ? <Text style={s.noteItemBody} numberOfLines={2}>{item.description}</Text> : null}
                  {item.tags && item.tags.length > 0 ? (
                    <View style={s.tagsRow}>{item.tags.map((t) => <View key={t} style={s.tagBadge}><Text style={s.tagText}>#{t}</Text></View>)}</View>
                  ) : null}
                </TouchableOpacity>
              )}
            />
          )}
        </SafeAreaView>
      </Modal>

      {/* ─── Tasks Modal ──────────────────────────────────────────────────── */}
      <Modal visible={isTasksViewOpen} animationType="slide">
        <SafeAreaView style={s.safe}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => setIsTasksViewOpen(false)} style={s.iconButton}><ArrowLeft size={20} color="#f4f4f5" /></TouchableOpacity>
            <Text style={s.modalHeaderTitle}>Tasks ({openTasksCount} open)</Text>
            <TouchableOpacity onPress={openNewTask} style={s.iconButton}><Plus size={22} color="#a895ff" /></TouchableOpacity>
          </View>
          <View style={s.searchBox}>
            <Search size={16} color="#777" />
            <TextInput style={s.searchInput} placeholder="Search tasks…" placeholderTextColor="#666" value={searchQuery} onChangeText={setSearchQuery} />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 42 }} contentContainerStyle={s.chipsScroll}>
            {([["all", `All (${tasks.length})`], ["open", `Open (${openTasksCount})`], ["done", `Done (${tasks.length - openTasksCount})`]] as const).map(([k, label]) => (
              <TouchableOpacity key={k} style={[s.chip, taskStatusFilter === k && s.chipActive]} onPress={() => setTaskStatusFilter(k)}>
                <Text style={[s.chipText, taskStatusFilter === k && s.chipTextActive]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          {filteredTasks.length === 0 ? (
            <View style={s.centerBox}>
              <CheckSquare size={40} color="#454659" />
              <Text style={s.emptyTitle}>{searchQuery ? "No matching tasks" : "No tasks yet"}</Text>
              <TouchableOpacity style={s.primaryBtn} onPress={openNewTask}><Text style={s.primaryBtnText}>+ New task</Text></TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={filteredTasks}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item }) => {
                const done = Boolean(item.content?.completed);
                const checklist = Array.isArray(item.content?.checklist) ? item.content.checklist : [];
                return (
                  <View style={[s.noteItem, done && { opacity: 0.7 }]}>
                    <View style={s.noteTopRow}>
                      <TouchableOpacity style={[s.checkbox, done && s.checkboxChecked, { marginRight: 10 }]} onPress={() => toggleTaskDone(item)}>
                        {done ? <Check size={12} color="#fff" /> : null}
                      </TouchableOpacity>
                      <Text style={[s.noteItemTitle, done && { textDecorationLine: "line-through", color: "#858695" }]} numberOfLines={2}>{item.title}</Text>
                      <View style={s.noteRowActions}>
                        <TouchableOpacity onPress={() => openEditTask(item)} style={{ padding: 4 }}><Edit2 size={16} color="#858695" /></TouchableOpacity>
                        <TouchableOpacity onPress={() => handleDeleteItem(item, "Task")} style={{ padding: 4 }}><Trash2 size={16} color="#ff969e" /></TouchableOpacity>
                      </View>
                    </View>
                    {item.description ? <Text style={s.noteItemBody} numberOfLines={2}>{item.description}</Text> : null}
                    {item.content?.due_date ? <Text style={[s.hostLabel, { color: "#f1c27d" }]}>Due: {item.content.due_date}</Text> : null}
                    {checklist.map((step) => (
                      <TouchableOpacity key={step.id} style={s.checklistRow} onPress={() => toggleChecklistStep(item, step.id)}>
                        <View style={[s.checkbox, step.done && s.checkboxChecked, { width: 15, height: 15 }]}>
                          {step.done ? <Check size={10} color="#fff" /> : null}
                        </View>
                        <Text style={[s.checklistText, step.done && { textDecorationLine: "line-through", color: "#78798a" }]}>{step.text}</Text>
                      </TouchableOpacity>
                    ))}
                    {item.tags && item.tags.length > 0 ? (
                      <View style={[s.tagsRow, { marginTop: 6 }]}>{item.tags.map((t) => <View key={t} style={s.tagBadge}><Text style={s.tagText}>#{t}</Text></View>)}</View>
                    ) : null}
                  </View>
                );
              }}
            />
          )}
        </SafeAreaView>
      </Modal>

      {/* ─── Notes Modal ──────────────────────────────────────────────────── */}
      <Modal visible={isNotesViewOpen} animationType="slide">
        <SafeAreaView style={s.safe}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => setIsNotesViewOpen(false)} style={s.iconButton}><ArrowLeft size={20} color="#f4f4f5" /></TouchableOpacity>
            <Text style={s.modalHeaderTitle}>Notes ({notes.length})</Text>
            <TouchableOpacity onPress={openNewNote} style={s.iconButton}><Plus size={22} color="#a895ff" /></TouchableOpacity>
          </View>
          <View style={s.searchBox}>
            <Search size={16} color="#777" />
            <TextInput style={s.searchInput} placeholder="Search notes…" placeholderTextColor="#666" value={searchQuery} onChangeText={setSearchQuery} />
          </View>
          {localLoading ? (
            <View style={s.centerBox}><ActivityIndicator color="#7864df" size="large" /><Text style={s.mutedText}>Loading local notes…</Text></View>
          ) : filteredNotes.length === 0 ? (
            <View style={s.centerBox}>
              <FileText size={40} color="#454659" />
              <Text style={s.emptyTitle}>{searchQuery ? "No matching notes found" : !lastSyncedAt ? "No local notes yet. Create one or press Sync Now." : "No notes yet"}</Text>
              <TouchableOpacity style={s.primaryBtn} onPress={openNewNote}><Text style={s.primaryBtnText}>+ Add note</Text></TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={filteredNotes}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item }) => {
                const isPinned = Boolean(item.content?.is_pinned);
                return (
                  <View style={[s.noteItem, isPinned && s.noteItemPinned]}>
                    <View style={s.noteTopRow}>
                      <Text style={s.noteItemTitle} numberOfLines={1}>{item.title}</Text>
                      <View style={s.noteRowActions}>
                        <TouchableOpacity onPress={() => handleTogglePin(item)} style={{ padding: 4 }}>{isPinned ? <Pin size={16} color="#a895ff" /> : <PinOff size={16} color="#666" />}</TouchableOpacity>
                        <TouchableOpacity onPress={() => openEditNote(item)} style={{ padding: 4 }}><Edit2 size={16} color="#858695" /></TouchableOpacity>
                        <TouchableOpacity onPress={() => handleDeleteItem(item, "Note")} style={{ padding: 4 }}><Trash2 size={16} color="#ff969e" /></TouchableOpacity>
                      </View>
                    </View>
                    {item.content?.body ? <Text style={s.noteItemBody} numberOfLines={3}>{item.content.body}</Text> : null}
                    {item.tags && item.tags.length > 0 && (
                      <View style={s.tagsRow}>{item.tags.map((tag) => <View key={tag} style={s.tagBadge}><Text style={s.tagText}>#{tag}</Text></View>)}</View>
                    )}
                    <Text style={s.noteItemDate}>
                      {new Date(item.updated_at).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      {item.revision === 0 ? " · Local draft" : ""}
                    </Text>
                  </View>
                );
              }}
            />
          )}
        </SafeAreaView>
      </Modal>

      {/* ─── Library Modal ────────────────────────────────────────────────── */}
      <Modal visible={isLibraryViewOpen} animationType="slide">
        <SafeAreaView style={s.safe}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => setIsLibraryViewOpen(false)} style={s.iconButton}><ArrowLeft size={20} color="#f4f4f5" /></TouchableOpacity>
            <Text style={s.modalHeaderTitle}>Library ({documents.length})</Text>
            <TouchableOpacity onPress={openUploadDoc} style={s.iconButton}><Upload size={20} color="#8bc5ff" /></TouchableOpacity>
          </View>
          <View style={s.searchBox}>
            <Search size={16} color="#777" />
            <TextInput style={s.searchInput} placeholder="Search documents…" placeholderTextColor="#666" value={searchQuery} onChangeText={setSearchQuery} />
          </View>
          {docCollections.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 42 }} contentContainerStyle={s.chipsScroll}>
              {["All", ...docCollections].map((col) => (
                <TouchableOpacity key={col} style={[s.chip, selectedCollection === col && s.chipActive]} onPress={() => setSelectedCollection(col)}>
                  <Text style={[s.chipText, selectedCollection === col && s.chipTextActive]}>{col}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
          {filteredDocs.length === 0 ? (
            <View style={s.centerBox}>
              <BookOpen size={40} color="#454659" />
              <Text style={s.emptyTitle}>{searchQuery ? "No matching documents" : "No documents uploaded yet"}</Text>
              <TouchableOpacity style={s.primaryBtn} onPress={openUploadDoc}><Text style={s.primaryBtnText}>+ Upload PDF or file</Text></TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={filteredDocs}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item }) => (
                <View style={s.noteItem}>
                  <View style={s.noteTopRow}>
                    <Text style={s.noteItemTitle} numberOfLines={2}>{item.title}</Text>
                    <View style={s.noteRowActions}>
                      <TouchableOpacity onPress={() => openDocument(item)} style={{ padding: 4 }}><Eye size={16} color="#8bc5ff" /></TouchableOpacity>
                      <TouchableOpacity onPress={() => openEditDoc(item)} style={{ padding: 4 }}><Edit2 size={16} color="#858695" /></TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDeleteItem(item, "Document")} style={{ padding: 4 }}><Trash2 size={16} color="#ff969e" /></TouchableOpacity>
                    </View>
                  </View>
                  <Text style={[s.hostLabel, { color: "#8bc5ff" }]}>
                    {item.content?.original_file_name || "Document"}{item.content?.file_size ? ` · ${formatFileSize(item.content.file_size)}` : ""}
                  </Text>
                  {item.description ? <Text style={s.noteItemBody} numberOfLines={3}>{item.description}</Text> : null}
                  <View style={s.tagsRow}>
                    {item.content?.collection ? <View style={[s.tagBadge, { backgroundColor: "#1c2436" }]}><Text style={[s.tagText, { color: "#8bc5ff" }]}>{item.content.collection}</Text></View> : null}
                    {item.content?.reading_page ? (
                      <View style={[s.tagBadge, { backgroundColor: "#1e332b" }]}>
                        <Text style={[s.tagText, { color: "#8ed8ad" }]}>
                          Page {item.content.reading_page}{item.content.reading_progress_pct !== undefined ? ` (${item.content.reading_progress_pct}%)` : ""}
                        </Text>
                      </View>
                    ) : null}
                    {(item.tags || []).map((tag) => <View key={tag} style={s.tagBadge}><Text style={s.tagText}>#{tag}</Text></View>)}
                  </View>
                  <Text style={s.noteItemDate}>{new Date(item.updated_at).toLocaleDateString()}{item.revision === 0 ? " · Local draft" : ""}</Text>
                </View>
              )}
            />
          )}
        </SafeAreaView>
      </Modal>

      {/* ─── YouTube & Bookmarks Modal ────────────────────────────────────── */}
      <Modal visible={Boolean(linksModalKind)} animationType="slide">
        <SafeAreaView style={s.safe}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => setLinksModalKind(null)} style={s.iconButton}><ArrowLeft size={20} color="#f4f4f5" /></TouchableOpacity>
            <Text style={s.modalHeaderTitle}>{linksModalKind === "youtube" ? `YouTube (${youtubeItems.length})` : `Bookmarks (${bookmarks.length})`}</Text>
            <TouchableOpacity onPress={() => linksModalKind && openNewLink(linksModalKind)} style={s.iconButton}><Plus size={22} color="#a895ff" /></TouchableOpacity>
          </View>
          <View style={s.searchBox}>
            <Search size={16} color="#777" />
            <TextInput style={s.searchInput} placeholder={linksModalKind === "youtube" ? "Search videos…" : "Search bookmarks…"} placeholderTextColor="#666" value={searchQuery} onChangeText={setSearchQuery} />
          </View>
          {linkCollections.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 42 }} contentContainerStyle={s.chipsScroll}>
              {["All", ...linkCollections].map((col) => (
                <TouchableOpacity key={col} style={[s.chip, selectedCollection === col && s.chipActive]} onPress={() => setSelectedCollection(col)}>
                  <Text style={[s.chipText, selectedCollection === col && s.chipTextActive]}>{col}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
          {filteredLinks.length === 0 ? (
            <View style={s.centerBox}>
              {linksModalKind === "youtube" ? <Youtube size={40} color="#454659" /> : <Bookmark size={40} color="#454659" />}
              <Text style={s.emptyTitle}>{searchQuery ? "No matching items found" : linksModalKind === "youtube" ? "No saved videos yet" : "No saved bookmarks yet"}</Text>
              <TouchableOpacity style={s.primaryBtn} onPress={() => linksModalKind && openNewLink(linksModalKind)}>
                <Text style={s.primaryBtnText}>{linksModalKind === "youtube" ? "+ Save video" : "+ Save link"}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={filteredLinks}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item }) => (
                <View style={s.noteItem}>
                  {item.type === "youtube" && item.content?.thumbnail_url ? (
                    <TouchableOpacity onPress={() => openExternalUrl(item.url)} style={s.thumbBox}>
                      <Image source={{ uri: item.content.thumbnail_url }} style={s.thumbImg} resizeMode="cover" />
                    </TouchableOpacity>
                  ) : null}
                  <View style={s.noteTopRow}>
                    <Text style={s.noteItemTitle} numberOfLines={2}>{item.title}</Text>
                    <View style={s.noteRowActions}>
                      <TouchableOpacity onPress={() => openExternalUrl(item.url)} style={{ padding: 4 }}><ExternalLink size={16} color="#8ed8ad" /></TouchableOpacity>
                      <TouchableOpacity onPress={() => openEditLink(item)} style={{ padding: 4 }}><Edit2 size={16} color="#858695" /></TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDeleteItem(item, item.type === "youtube" ? "Video" : "Bookmark")} style={{ padding: 4 }}><Trash2 size={16} color="#ff969e" /></TouchableOpacity>
                    </View>
                  </View>
                  {item.content?.channel_name ? <Text style={s.hostLabel}>{item.content.channel_name}</Text> : item.url ? <Text style={s.hostLabel}>{getHostnameLabel(item.url)}</Text> : null}
                  {item.description ? <Text style={s.noteItemBody} numberOfLines={3}>{item.description}</Text> : null}
                  <View style={s.tagsRow}>
                    {item.content?.collection ? <View style={[s.tagBadge, { backgroundColor: "#1c2436" }]}><Text style={[s.tagText, { color: "#8bc5ff" }]}>{item.content.collection}</Text></View> : null}
                    {(item.tags || []).map((tag) => <View key={tag} style={s.tagBadge}><Text style={s.tagText}>#{tag}</Text></View>)}
                  </View>
                  <Text style={s.noteItemDate}>{new Date(item.updated_at).toLocaleDateString()}{item.revision === 0 ? " · Local draft" : ""}</Text>
                </View>
              )}
            />
          )}
        </SafeAreaView>
      </Modal>

      {/* ─── Note Editor Modal ────────────────────────────────────────────── */}
      <Modal visible={isEditorOpen} animationType="fade" transparent>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.modalOverlay}>
          <View style={s.editorBox}>
            <View style={s.editorHeader}>
              <Text style={s.editorTitle}>{editingNote ? "Edit Note" : "New Note"}</Text>
              <TouchableOpacity onPress={() => !savingNote && setIsEditorOpen(false)}><X size={20} color="#858695" /></TouchableOpacity>
            </View>
            <TextInput style={s.editorInput} placeholder="Note title *" placeholderTextColor="#666" value={titleInput} onChangeText={setTitleInput} editable={!savingNote} />
            <TextInput style={[s.editorInput, { minHeight: 120, textAlignVertical: "top" }]} placeholder="Note body or details…" placeholderTextColor="#666" value={bodyInput} onChangeText={setBodyInput} multiline numberOfLines={5} editable={!savingNote} />
            <TextInput style={s.editorInput} placeholder="Tags (comma separated, e.g. idea, project)" placeholderTextColor="#666" value={tagsInput} onChangeText={setTagsInput} editable={!savingNote} />
            <TouchableOpacity style={s.pinToggle} onPress={() => setIsPinnedInput(!isPinnedInput)} disabled={savingNote}>
              <View style={[s.checkbox, isPinnedInput && s.checkboxChecked]}>{isPinnedInput && <Text style={{ color: "white", fontSize: 11, fontWeight: "bold" }}>✓</Text>}</View>
              <Text style={s.pinToggleText}>Pin note to top</Text>
            </TouchableOpacity>
            <View style={s.editorActions}>
              <TouchableOpacity style={s.cancelBtn} onPress={() => setIsEditorOpen(false)} disabled={savingNote}><Text style={s.cancelBtnText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={s.saveBtn} onPress={saveNote} disabled={savingNote}><Text style={s.saveBtnText}>{savingNote ? "Saving…" : "Save Locally"}</Text></TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Task Editor Modal ────────────────────────────────────────────── */}
      <Modal visible={isTaskModalOpen} animationType="fade" transparent>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.modalOverlay}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }} keyboardShouldPersistTaps="handled">
            <View style={s.editorBox}>
              <View style={s.editorHeader}>
                <Text style={s.editorTitle}>{editingTask ? "Edit Task" : "New Task"}</Text>
                <TouchableOpacity onPress={() => !savingTask && setIsTaskModalOpen(false)}><X size={20} color="#858695" /></TouchableOpacity>
              </View>
              <TextInput style={s.editorInput} placeholder="Task title *" placeholderTextColor="#666" value={taskTitle} onChangeText={setTaskTitle} editable={!savingTask} />
              <TextInput style={[s.editorInput, { minHeight: 70, textAlignVertical: "top" }]} placeholder="Details (optional)" placeholderTextColor="#666" value={taskDetails} onChangeText={setTaskDetails} multiline editable={!savingTask} />
              <TextInput style={s.editorInput} placeholder="Due date (YYYY-MM-DD, optional)" placeholderTextColor="#666" value={taskDue} onChangeText={setTaskDue} editable={!savingTask} />
              <TextInput style={s.editorInput} placeholder="Tags (comma separated)" placeholderTextColor="#666" value={taskTags} onChangeText={setTaskTags} editable={!savingTask} />
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TextInput style={[s.editorInput, { flex: 1 }]} placeholder="Add checklist step…" placeholderTextColor="#666" value={newStepText} onChangeText={setNewStepText} editable={!savingTask} />
                <TouchableOpacity style={s.fetchBtn} onPress={addChecklistStep} disabled={savingTask}><Text style={s.fetchBtnText}>Add</Text></TouchableOpacity>
              </View>
              {taskChecklist.map((step) => (
                <View key={step.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}>
                  <TouchableOpacity
                    style={[s.checkbox, step.done && s.checkboxChecked]}
                    onPress={() => setTaskChecklist((prev) => prev.map((st) => st.id === step.id ? { ...st, done: !st.done } : st))}
                  >
                    {step.done ? <Check size={10} color="#fff" /> : null}
                  </TouchableOpacity>
                  <Text style={{ flex: 1, color: "#e4e4ec", fontSize: 12 }}>{step.text}</Text>
                  <TouchableOpacity onPress={() => setTaskChecklist((prev) => prev.filter((st) => st.id !== step.id))}><X size={14} color="#858695" /></TouchableOpacity>
                </View>
              ))}
              <View style={s.editorActions}>
                <TouchableOpacity style={s.cancelBtn} onPress={() => setIsTaskModalOpen(false)} disabled={savingTask}><Text style={s.cancelBtnText}>Cancel</Text></TouchableOpacity>
                <TouchableOpacity style={s.saveBtn} onPress={saveTask} disabled={savingTask}><Text style={s.saveBtnText}>{savingTask ? "Saving…" : "Save Locally"}</Text></TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Document Upload / Edit Modal ─────────────────────────────────── */}
      <Modal visible={isDocModalOpen} animationType="fade" transparent>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.modalOverlay}>
          <View style={s.editorBox}>
            <View style={s.editorHeader}>
              <Text style={s.editorTitle}>{editingDoc ? "Edit Document" : "Upload Document"}</Text>
              <TouchableOpacity onPress={() => !savingDoc && setIsDocModalOpen(false)}><X size={20} color="#858695" /></TouchableOpacity>
            </View>
            {!editingDoc ? (
              <TouchableOpacity style={s.filePickBtn} onPress={pickFile} disabled={savingDoc}>
                <Upload size={18} color="#8bc5ff" />
                <Text style={s.filePickText}>{pickedAsset ? `${pickedAsset.name} (${formatFileSize(pickedAsset.size)})` : "Pick PDF, EPUB, TXT, or Image"}</Text>
              </TouchableOpacity>
            ) : null}
            <TextInput style={s.editorInput} placeholder="Title *" placeholderTextColor="#666" value={docTitle} onChangeText={setDocTitle} editable={!savingDoc} />
            <TextInput style={[s.editorInput, { minHeight: 75, textAlignVertical: "top" }]} placeholder="Description (optional)" placeholderTextColor="#666" value={docDesc} onChangeText={setDocDesc} multiline editable={!savingDoc} />
            <TextInput style={s.editorInput} placeholder="Collection (e.g. Books)" placeholderTextColor="#666" value={docCollection} onChangeText={setDocCollection} editable={!savingDoc} />
            <TextInput style={s.editorInput} placeholder="Tags (comma separated)" placeholderTextColor="#666" value={docTags} onChangeText={setDocTags} editable={!savingDoc} />
            {editingDoc ? (
              <>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <TextInput style={[s.editorInput, { flex: 1 }]} placeholder="Current page" placeholderTextColor="#666" keyboardType="numeric" value={docReadPage} onChangeText={setDocReadPage} editable={!savingDoc} />
                  <TextInput style={[s.editorInput, { flex: 1 }]} placeholder="Total pages" placeholderTextColor="#666" keyboardType="numeric" value={docTotalPages} onChangeText={setDocTotalPages} editable={!savingDoc} />
                </View>
                <TextInput style={s.editorInput} placeholder="Reading note (optional)" placeholderTextColor="#666" value={docReadNote} onChangeText={setDocReadNote} editable={!savingDoc} />
              </>
            ) : null}
            {uploadStage ? <Text style={{ color: "#a895ff", fontSize: 12 }}>{uploadStage}</Text> : null}
            <View style={s.editorActions}>
              <TouchableOpacity style={s.cancelBtn} onPress={() => setIsDocModalOpen(false)} disabled={savingDoc}><Text style={s.cancelBtnText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={s.saveBtn} onPress={saveDocument} disabled={savingDoc}><Text style={s.saveBtnText}>{savingDoc ? "Uploading…" : editingDoc ? "Save Locally" : "Upload & Save"}</Text></TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Bookmark / YouTube Editor Modal ──────────────────────────────── */}
      <Modal visible={Boolean(linkEditorKind)} animationType="fade" transparent>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.modalOverlay}>
          <View style={s.editorBox}>
            <View style={s.editorHeader}>
              <Text style={s.editorTitle}>{editingLink ? `Edit ${linkEditorKind === "youtube" ? "Video" : "Bookmark"}` : linkEditorKind === "youtube" ? "Save YouTube Video" : "Save Bookmark"}</Text>
              <TouchableOpacity onPress={() => !savingLink && setLinkEditorKind(null)}><X size={20} color="#858695" /></TouchableOpacity>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <TextInput style={[s.editorInput, { flex: 1 }]} placeholder={linkEditorKind === "youtube" ? "https://youtube.com/watch?v=..." : "https://example.com"} placeholderTextColor="#666" value={linkUrl} onChangeText={setLinkUrl} autoCapitalize="none" keyboardType="url" editable={!savingLink} />
              {linkEditorKind === "youtube" ? (
                <TouchableOpacity style={s.fetchBtn} onPress={fetchYouTubeMeta} disabled={fetchingMeta || savingLink}>
                  <Sparkles size={14} color="#a895ff" /><Text style={s.fetchBtnText}>{fetchingMeta ? "…" : "Info"}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <TextInput style={s.editorInput} placeholder="Title (optional)" placeholderTextColor="#666" value={linkTitle} onChangeText={setLinkTitle} editable={!savingLink} />
            <TextInput style={[s.editorInput, { minHeight: 75, textAlignVertical: "top" }]} placeholder="Description (optional)" placeholderTextColor="#666" value={linkDesc} onChangeText={setLinkDesc} multiline editable={!savingLink} />
            <TextInput style={s.editorInput} placeholder="Collection (e.g. AI / ML, Docs)" placeholderTextColor="#666" value={linkCollection} onChangeText={setLinkCollection} editable={!savingLink} />
            <TextInput style={s.editorInput} placeholder="Tags (comma separated)" placeholderTextColor="#666" value={linkTags} onChangeText={setLinkTags} editable={!savingLink} />
            <View style={s.editorActions}>
              <TouchableOpacity style={s.cancelBtn} onPress={() => setLinkEditorKind(null)} disabled={savingLink}><Text style={s.cancelBtnText}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={s.saveBtn} onPress={saveLink} disabled={savingLink}><Text style={s.saveBtnText}>{savingLink ? "Saving…" : "Save Locally"}</Text></TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ─── Utilities Modal ──────────────────────────────────────────────── */}
      <UtilitiesModal visible={isUtilitiesOpen} onClose={() => setIsUtilitiesOpen(false)} />

      {/* ─── Settings Modal ───────────────────────────────────────────────── */}
      <SettingsModal
        visible={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        user={session.user}
        deviceId={deviceId}
        syncStatus={syncStatus}
        lastSyncedAt={lastSyncedAt}
        pendingCount={pendingCount}
        conflictsCount={conflicts.length}
        cachedItemsCount={allActiveItems.length}
        onSyncNow={sync}
        onClearCache={async () => {
          await notesSyncEngine.clearLocalWorkspace(session.user.id);
          await refreshLocalState();
        }}
        onSignOut={signOut}
      />

      {/* ─── Conflict Resolution Modal ─────────────────────────────────────── */}
      <Modal visible={Boolean(activeConflict)} animationType="fade" transparent>
        <View style={s.modalOverlay}>
          <View style={s.editorBox}>
            <View style={s.editorHeader}>
              <Text style={s.editorTitle}>Resolve Sync Conflict</Text>
              <TouchableOpacity onPress={() => !resolvingConflict && setActiveConflict(null)}><X size={20} color="#858695" /></TouchableOpacity>
            </View>
            <Text style={s.mutedText}>This item changed on another device while you had local edits.</Text>
            {activeConflict ? (
              <>
                <View style={s.conflictCard}>
                  <Text style={s.conflictLabel}>YOUR LOCAL VERSION (base rev {activeConflict.localRevision ?? 0})</Text>
                  <Text style={s.conflictNoteTitle}>{activeConflict.operation === "delete" ? "(Deleted locally)" : activeConflict.localItem?.title || "Untitled"}</Text>
                  <Text style={s.conflictBody} numberOfLines={4}>{activeConflict.operation === "delete" ? "You deleted this item locally." : ((activeConflict.localItem?.content as { body?: string } | undefined)?.body || activeConflict.localItem?.url || activeConflict.localItem?.description || "No details")}</Text>
                </View>
                <View style={s.conflictCard}>
                  <Text style={s.conflictLabel}>SERVER VERSION (rev {activeConflict.remoteRevision})</Text>
                  <Text style={s.conflictNoteTitle}>{activeConflict.remoteItem?.deleted_at ? "(Deleted on server)" : activeConflict.remoteItem?.title || "(Missing on server)"}</Text>
                  <Text style={s.conflictBody} numberOfLines={4}>{activeConflict.remoteItem?.deleted_at ? "This item was deleted on another device." : ((activeConflict.remoteItem?.content as { body?: string } | undefined)?.body || activeConflict.remoteItem?.url || activeConflict.remoteItem?.description || "No details")}</Text>
                </View>
                <View style={s.editorActions}>
                  <TouchableOpacity style={s.cancelBtn} disabled={resolvingConflict} onPress={() => handleResolveConflict("keep_remote")}><Text style={s.cancelBtnText}>Keep Server</Text></TouchableOpacity>
                  <TouchableOpacity style={s.saveBtn} disabled={resolvingConflict} onPress={() => handleResolveConflict("keep_local")}><Text style={s.saveBtnText}>Keep Mine</Text></TouchableOpacity>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#0c0d12" },
  container: { padding: 20, paddingTop: 18, paddingBottom: 36 },
  header: { flexDirection: "row", alignItems: "center", gap: 11, marginBottom: 20 },
  logo: { width: 36, height: 36, borderRadius: 11, backgroundColor: "#a895ff", alignItems: "center", justifyContent: "center" },
  logoText: { fontSize: 21, fontWeight: "800", color: "#171326" },
  brand: { fontSize: 17, fontWeight: "700", color: "#f4f4f5" },
  sub: { fontSize: 8, letterSpacing: 1.5, color: "#858695", marginTop: 3 },
  syncBtn: { flexDirection: "row", alignItems: "center", gap: 7, backgroundColor: "#7864df", paddingHorizontal: 10, paddingVertical: 10, borderRadius: 9 },
  syncText: { fontSize: 11, fontWeight: "600", color: "white" },
  userRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12, padding: 12, backgroundColor: "#14151d", borderRadius: 10, borderWidth: 1, borderColor: "#252630" },
  avatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: "#a895ff", alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 13, fontWeight: "700", color: "#171326" },
  userEmail: { flex: 1, fontSize: 11, color: "#c0c0d0" },
  signOutBtn: { padding: 4 },
  globalSearchTrigger: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#12131a", borderWidth: 1, borderColor: "#252630", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, marginBottom: 20 },
  errorBanner: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: "#2b1619", borderWidth: 1, borderColor: "#5e262c", borderRadius: 10, padding: 12, marginBottom: 16, gap: 10 },
  errorBannerText: { color: "#ff969e", fontSize: 11, flex: 1 },
  retryText: { color: "#f4f4f5", fontSize: 11, fontWeight: "700" },
  conflictBanner: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#272013", borderWidth: 1, borderColor: "#614b23", borderRadius: 10, padding: 12, marginBottom: 16 },
  conflictBannerText: { color: "#f1c27d", fontSize: 11, fontWeight: "600", flex: 1 },
  eyebrow: { fontSize: 9, letterSpacing: 1.8, fontWeight: "700", color: "#858695", marginBottom: 13 },
  title: { fontSize: 32, lineHeight: 39, fontWeight: "700", letterSpacing: -1, color: "#f4f4f5" },
  description: { fontSize: 12, color: "#858695", lineHeight: 20, marginTop: 12, marginBottom: 30 },
  section: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 14 },
  sectionTitle: { fontSize: 15, fontWeight: "600", color: "#eeeef5" },
  muted: { fontSize: 10, color: "#858695" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  card: { width: "48%", flexGrow: 1, minHeight: 133, backgroundColor: "#14151d", borderWidth: 1, borderColor: "#292a35", borderRadius: 13, padding: 14 },
  iconBox: { width: 37, height: 37, borderRadius: 10, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  cardTitle: { fontSize: 12, fontWeight: "600", color: "#f0f0f6" },
  cardSub: { fontSize: 10, color: "#858695", marginTop: 5 },
  quickRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 16 },
  quickAddBtn: { flexGrow: 1, minWidth: "28%", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: "#201d2d", borderWidth: 1, borderColor: "#453b6b", borderRadius: 11, paddingVertical: 11 },
  quickAddText: { color: "#c8baff", fontSize: 11, fontWeight: "600" },
  syncCard: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 16, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: "#302b4b", backgroundColor: "#191725" },
  cloud: { width: 38, height: 38, borderRadius: 10, backgroundColor: "#2c2546", alignItems: "center", justifyContent: "center" },
  syncHeading: { fontSize: 12, fontWeight: "600", color: "#f0eff7" },
  syncDesc: { fontSize: 10, color: "#a09faf", marginTop: 5, lineHeight: 15 },
  footer: { fontSize: 8, letterSpacing: 1.5, color: "#555664", marginTop: 30, textAlign: "center" },

  authContainer: { flexGrow: 1, justifyContent: "center", padding: 28 },
  authLogo: { width: 48, height: 48, borderRadius: 14, backgroundColor: "#a895ff", alignItems: "center", justifyContent: "center", alignSelf: "center", marginBottom: 12 },
  authLogoText: { fontSize: 26, fontWeight: "800", color: "#171326" },
  authBrand: { fontSize: 20, fontWeight: "700", color: "#f4f4f5", textAlign: "center", marginBottom: 24 },
  authTitle: { fontSize: 22, fontWeight: "700", color: "#f4f4f5", textAlign: "center", marginBottom: 6 },
  authSub: { fontSize: 12, color: "#858695", textAlign: "center", marginBottom: 28 },
  input: { backgroundColor: "#14151d", borderWidth: 1, borderColor: "#292a35", borderRadius: 10, paddingHorizontal: 14, paddingVertical: 13, fontSize: 14, color: "#f4f4f5", marginBottom: 12 },
  errorText: { color: "#ff969e", fontSize: 12, marginBottom: 10, textAlign: "center" },
  authBtn: { backgroundColor: "#7864df", borderRadius: 10, paddingVertical: 14, alignItems: "center", marginTop: 4 },
  authBtnText: { color: "white", fontSize: 14, fontWeight: "700" },
  switchText: { color: "#858695", fontSize: 13, textAlign: "center", marginTop: 20 },

  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: "#252630" },
  modalHeaderTitle: { fontSize: 17, fontWeight: "700", color: "#f4f4f5" },
  iconButton: { padding: 6 },
  searchBox: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#14151d", marginHorizontal: 16, marginVertical: 12, borderRadius: 9, borderWidth: 1, borderColor: "#252630", paddingHorizontal: 12, paddingVertical: 8 },
  searchInput: { flex: 1, color: "#f4f4f5", fontSize: 13 },
  chipsScroll: { paddingHorizontal: 16, gap: 8, alignItems: "center", marginBottom: 6 },
  chip: { backgroundColor: "#14151d", borderWidth: 1, borderColor: "#282934", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, marginRight: 8 },
  chipActive: { backgroundColor: "#27223d", borderColor: "#7864df" },
  chipText: { color: "#9c9db2", fontSize: 11 },
  chipTextActive: { color: "#e4dcff", fontWeight: "600" },
  centerBox: { flex: 1, alignItems: "center", justifyContent: "center", padding: 30, gap: 12 },
  mutedText: { color: "#858695", fontSize: 12 },
  emptyTitle: { color: "#858695", fontSize: 14, marginTop: 4, textAlign: "center" },
  primaryBtn: { backgroundColor: "#7864df", paddingHorizontal: 18, paddingVertical: 11, borderRadius: 8, marginTop: 8 },
  primaryBtnText: { color: "white", fontWeight: "600", fontSize: 13 },
  noteItem: { backgroundColor: "#14151d", borderWidth: 1, borderColor: "#262734", borderRadius: 12, padding: 14, marginBottom: 10 },
  noteItemPinned: { borderColor: "#55459b", backgroundColor: "#171524" },
  thumbBox: { width: "100%", height: 170, borderRadius: 8, overflow: "hidden", marginBottom: 10, backgroundColor: "#0c0d12" },
  thumbImg: { width: "100%", height: "100%" },
  noteTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  noteItemTitle: { fontSize: 14, fontWeight: "600", color: "#f4f4f5", flex: 1, marginRight: 8 },
  hostLabel: { fontSize: 11, color: "#8ed8ad", marginBottom: 6 },
  noteRowActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  noteItemBody: { fontSize: 12, color: "#9a9bb0", lineHeight: 17, marginBottom: 8 },
  checklistRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 },
  checklistText: { color: "#c4c5d4", fontSize: 12, flex: 1 },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  tagBadge: { backgroundColor: "#222330", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 4 },
  tagText: { color: "#a895ff", fontSize: 10 },
  noteItemDate: { fontSize: 9, color: "#666775" },

  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "center", padding: 20 },
  editorBox: { backgroundColor: "#13141c", borderRadius: 14, borderWidth: 1, borderColor: "#2b2c3a", padding: 20, gap: 12 },
  editorHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  editorTitle: { fontSize: 17, fontWeight: "700", color: "#f4f4f5" },
  editorInput: { backgroundColor: "#1a1b26", borderWidth: 1, borderColor: "#2e3042", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 11, color: "#f4f4f5", fontSize: 13 },
  filePickBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderWidth: 1, borderStyle: "dashed", borderColor: "#3b3d54", backgroundColor: "#171822", borderRadius: 10, padding: 14 },
  filePickText: { color: "#c4c5d4", fontSize: 12, fontWeight: "600" },
  fetchBtn: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: "#22232e", borderWidth: 1, borderColor: "#302b4b", borderRadius: 8, paddingHorizontal: 12, justifyContent: "center" },
  fetchBtnText: { color: "#d4c7ff", fontSize: 12, fontWeight: "600" },
  pinToggle: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 4 },
  checkbox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: "#45475e", alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: "#7864df", borderColor: "#7864df" },
  pinToggleText: { color: "#c4c5d4", fontSize: 12 },
  editorActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 8 },
  cancelBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, backgroundColor: "#22232e" },
  cancelBtnText: { color: "#c4c5d4", fontSize: 12, fontWeight: "500" },
  saveBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, backgroundColor: "#7864df" },
  saveBtnText: { color: "white", fontSize: 12, fontWeight: "600" },
  conflictCard: { backgroundColor: "#1a1b26", borderWidth: 1, borderColor: "#2e3042", borderRadius: 10, padding: 12, gap: 4 },
  conflictLabel: { fontSize: 10, fontWeight: "700", color: "#a895ff", letterSpacing: 0.6 },
  conflictNoteTitle: { fontSize: 13, fontWeight: "700", color: "#f4f4f5" },
  conflictBody: { fontSize: 12, color: "#9c9db2" },
});
