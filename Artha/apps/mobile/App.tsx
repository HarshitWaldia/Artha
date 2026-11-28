import React, { useState, useEffect, useCallback } from "react";
import {
  SafeAreaView, ScrollView, StatusBar, StyleSheet, Text,
  TextInput, TouchableOpacity, View, KeyboardAvoidingView, Platform,
  Alert, Modal, FlatList, ActivityIndicator,
} from "react-native";
import {
  BookOpen, Bookmark, CheckSquare, Cloud, FileText, Grid2X2,
  RefreshCw, Youtube, LogOut, Plus, Trash2, Edit2, Pin, PinOff,
  Search, ArrowLeft, X
} from "lucide-react-native";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { fetchNotes, createNote, updateNote, deleteNote } from "./lib/notes";
import type { NoteItem } from "@artha/shared";

const defaultCards = [
  { title: "Notes", subtitle: "Capture your thoughts", icon: FileText, color: "#b5a3ff" },
  { title: "Library", subtitle: "Books and documents", icon: BookOpen, color: "#8bc5ff" },
  { title: "YouTube", subtitle: "Saved videos", icon: Youtube, color: "#ff969e" },
  { title: "Bookmarks", subtitle: "Useful websites", icon: Bookmark, color: "#8ed8ad" },
  { title: "Tasks", subtitle: "Things to get done", icon: CheckSquare, color: "#f1c27d" },
  { title: "Utilities", subtitle: "Everyday tools", icon: Grid2X2, color: "#d2a8ff" },
];

// ─── Auth Screen ────────────────────────────────────────────────────────────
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

          <TextInput
            style={s.input}
            placeholder="Email"
            placeholderTextColor="#555"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            autoComplete="email"
          />
          <TextInput
            style={s.input}
            placeholder="Password"
            placeholderTextColor="#555"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
          />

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

// ─── Main Dashboard & Notes Component ────────────────────────────────────────
function Dashboard({ session }: { session: Session }) {
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState("Up to date");

  // Notes state
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [isNotesViewOpen, setIsNotesViewOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Editor Modal state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [titleInput, setTitleInput] = useState("");
  const [bodyInput, setBodyInput] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [isPinnedInput, setIsPinnedInput] = useState(false);
  const [savingNote, setSavingNote] = useState(false);

  const loadNotes = useCallback(async () => {
    setNotesLoading(true);
    try {
      const data = await fetchNotes(session.user.id);
      setNotes(data);
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to load notes");
    } finally {
      setNotesLoading(false);
    }
  }, [session.user.id]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  async function sync() {
    setSyncing(true);
    setStatus("Syncing with Supabase…");
    try {
      await loadNotes();
      setStatus("Up to date");
    } catch {
      setStatus("Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
  }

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
    const tags = tagsInput.split(",").map(t => t.trim()).filter(Boolean);

    try {
      if (editingNote) {
        const updated = await updateNote(
          session.user.id,
          editingNote.id,
          {
            title: titleInput.trim(),
            body: bodyInput,
            tags,
            is_pinned: isPinnedInput,
          },
          editingNote.content || {},
          editingNote.revision
        );
        setNotes(prev =>
          prev.map(n => (n.id === updated.id ? updated : n)).sort((a, b) => {
            const aPin = a.content?.is_pinned ? 1 : 0;
            const bPin = b.content?.is_pinned ? 1 : 0;
            if (aPin !== bPin) return bPin - aPin;
            return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
          })
        );
      } else {
        const created = await createNote(session.user.id, {
          title: titleInput.trim(),
          body: bodyInput,
          tags,
          is_pinned: isPinnedInput,
        });
        setNotes(prev => [created, ...prev]);
      }
      setIsEditorOpen(false);
      setStatus("Saved to cloud");
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to save note");
    } finally {
      setSavingNote(false);
    }
  };

  const handleDelete = (note: NoteItem) => {
    Alert.alert("Delete Note", `Are you sure you want to delete "${note.title}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await deleteNote(session.user.id, note.id);
            setNotes(prev => prev.filter(n => n.id !== note.id));
            setStatus("Note deleted");
          } catch (err: unknown) {
            Alert.alert("Error", err instanceof Error ? err.message : "Failed to delete note");
          }
        },
      },
    ]);
  };

  const handleTogglePin = async (note: NoteItem) => {
    const newPinned = !note.content?.is_pinned;
    try {
      const updated = await updateNote(
        session.user.id,
        note.id,
        { is_pinned: newPinned },
        note.content || {},
        note.revision
      );
      setNotes(prev =>
        prev.map(n => (n.id === updated.id ? updated : n)).sort((a, b) => {
          const aPin = a.content?.is_pinned ? 1 : 0;
          const bPin = b.content?.is_pinned ? 1 : 0;
          if (aPin !== bPin) return bPin - aPin;
          return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
        })
      );
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to pin note");
    }
  };

  const filteredNotes = notes.filter(n => {
    const q = searchQuery.toLowerCase();
    const titleMatch = n.title.toLowerCase().includes(q);
    const bodyMatch = (n.content?.body || "").toLowerCase().includes(q);
    const tagMatch = (n.tags || []).some(t => t.toLowerCase().includes(q));
    return titleMatch || bodyMatch || tagMatch;
  });

  const initials = session.user.email?.[0]?.toUpperCase() ?? "?";

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={s.container}>
        {/* Header */}
        <View style={s.header}>
          <View style={s.logo}><Text style={s.logoText}>A</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={s.brand}>Artha</Text>
            <Text style={s.sub}>YOUR PERSONAL WORKSPACE</Text>
          </View>
          <TouchableOpacity style={s.syncBtn} onPress={sync} disabled={syncing}>
            <RefreshCw size={14} color="#fff" />
            <Text style={s.syncText}>{syncing ? "Syncing" : "Sync Now"}</Text>
          </TouchableOpacity>
        </View>

        {/* User row */}
        <View style={s.userRow}>
          <View style={s.avatar}><Text style={s.avatarText}>{initials}</Text></View>
          <Text style={s.userEmail} numberOfLines={1}>{session.user.email}</Text>
          <TouchableOpacity onPress={signOut} style={s.signOutBtn}>
            <LogOut size={16} color="#858695" />
          </TouchableOpacity>
        </View>

        <Text style={s.eyebrow}>A LITTLE SPACE FOR EVERYTHING</Text>
        <Text style={s.title}>Everything you save,{"\n"}<Text style={{ color: "#aa99ff" }}>all in one place.</Text></Text>
        <Text style={s.description}>Ideas, books, videos and useful links — together.</Text>

        <View style={s.section}>
          <Text style={s.sectionTitle}>Your workspace</Text>
          <Text style={s.muted}>{notes.length} note{notes.length === 1 ? "" : "s"}</Text>
        </View>

        {/* Workspace Cards */}
        <View style={s.grid}>
          {defaultCards.map(({ title, subtitle, icon: Icon, color }) => {
            const isNotesCard = title === "Notes";
            const cardSub = isNotesCard
              ? `${notes.length} saved note${notes.length === 1 ? "" : "s"}`
              : subtitle;
            return (
              <TouchableOpacity
                key={title}
                style={s.card}
                onPress={() => {
                  if (isNotesCard) {
                    setIsNotesViewOpen(true);
                  } else {
                    Alert.alert(title, `${title} module is planned for upcoming roadmap phases.`);
                  }
                }}
              >
                <View style={[s.iconBox, { backgroundColor: color + "20" }]}>
                  <Icon size={21} color={color} />
                </View>
                <Text style={s.cardTitle}>{title}</Text>
                <Text style={s.cardSub}>{cardSub}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Quick Add Note Button */}
        <TouchableOpacity style={s.quickAddBtn} onPress={openNewNote}>
          <Plus size={18} color="#fff" />
          <Text style={s.quickAddText}>Create a new note</Text>
        </TouchableOpacity>

        {/* Cloud Sync Status Card */}
        <View style={s.syncCard}>
          <View style={s.cloud}><Cloud size={20} color="#b5a3ff" /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.syncHeading}>Supabase PostgreSQL</Text>
            <Text style={s.syncDesc}>Status: {status}</Text>
          </View>
        </View>

        <Text style={s.footer}>ARTHA · FIND MEANING IN EVERYTHING</Text>
      </ScrollView>

      {/* ─── Notes Fullscreen Modal ────────────────────────────────────────── */}
      <Modal visible={isNotesViewOpen} animationType="slide">
        <SafeAreaView style={s.safe}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => setIsNotesViewOpen(false)} style={s.iconButton}>
              <ArrowLeft size={20} color="#f4f4f5" />
            </TouchableOpacity>
            <Text style={s.modalHeaderTitle}>Notes ({notes.length})</Text>
            <TouchableOpacity onPress={openNewNote} style={s.iconButton}>
              <Plus size={22} color="#a895ff" />
            </TouchableOpacity>
          </View>

          {/* Search Bar */}
          <View style={s.searchBox}>
            <Search size={16} color="#777" />
            <TextInput
              style={s.searchInput}
              placeholder="Search notes…"
              placeholderTextColor="#666"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>

          {notesLoading ? (
            <View style={s.centerBox}>
              <ActivityIndicator color="#7864df" size="large" />
              <Text style={s.mutedText}>Loading your notes…</Text>
            </View>
          ) : filteredNotes.length === 0 ? (
            <View style={s.centerBox}>
              <FileText size={40} color="#454659" />
              <Text style={s.emptyTitle}>
                {searchQuery ? "No matching notes found" : "No notes yet"}
              </Text>
              <TouchableOpacity style={s.primaryBtn} onPress={openNewNote}>
                <Text style={s.primaryBtnText}>+ Add first note</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={filteredNotes}
              keyExtractor={item => item.id}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item }) => {
                const isPinned = Boolean(item.content?.is_pinned);
                return (
                  <View style={[s.noteItem, isPinned && s.noteItemPinned]}>
                    <View style={s.noteTopRow}>
                      <Text style={s.noteItemTitle} numberOfLines={1}>{item.title}</Text>
                      <View style={s.noteRowActions}>
                        <TouchableOpacity onPress={() => handleTogglePin(item)} style={{ padding: 4 }}>
                          {isPinned ? <Pin size={16} color="#a895ff" /> : <PinOff size={16} color="#666" />}
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => openEditNote(item)} style={{ padding: 4 }}>
                          <Edit2 size={16} color="#858695" />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => handleDelete(item)} style={{ padding: 4 }}>
                          <Trash2 size={16} color="#ff969e" />
                        </TouchableOpacity>
                      </View>
                    </View>

                    {item.content?.body ? (
                      <Text style={s.noteItemBody} numberOfLines={3}>{item.content.body}</Text>
                    ) : null}

                    {item.tags && item.tags.length > 0 && (
                      <View style={s.tagsRow}>
                        {item.tags.map(tag => (
                          <View key={tag} style={s.tagBadge}>
                            <Text style={s.tagText}>#{tag}</Text>
                          </View>
                        ))}
                      </View>
                    )}

                    <Text style={s.noteItemDate}>
                      {new Date(item.updated_at).toLocaleDateString(undefined, {
                        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
                      })}
                    </Text>
                  </View>
                );
              }}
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
              <TouchableOpacity onPress={() => !savingNote && setIsEditorOpen(false)}>
                <X size={20} color="#858695" />
              </TouchableOpacity>
            </View>

            <TextInput
              style={s.editorInput}
              placeholder="Note title *"
              placeholderTextColor="#666"
              value={titleInput}
              onChangeText={setTitleInput}
              editable={!savingNote}
            />

            <TextInput
              style={[s.editorInput, { minHeight: 120, textAlignVertical: "top" }]}
              placeholder="Note body or details…"
              placeholderTextColor="#666"
              value={bodyInput}
              onChangeText={setBodyInput}
              multiline
              numberOfLines={5}
              editable={!savingNote}
            />

            <TextInput
              style={s.editorInput}
              placeholder="Tags (comma separated, e.g. idea, project)"
              placeholderTextColor="#666"
              value={tagsInput}
              onChangeText={setTagsInput}
              editable={!savingNote}
            />

            <TouchableOpacity
              style={s.pinToggle}
              onPress={() => setIsPinnedInput(!isPinnedInput)}
              disabled={savingNote}
            >
              <View style={[s.checkbox, isPinnedInput && s.checkboxChecked]}>
                {isPinnedInput && <Text style={{ color: "white", fontSize: 11, fontWeight: "bold" }}>✓</Text>}
              </View>
              <Text style={s.pinToggleText}>Pin note to top</Text>
            </TouchableOpacity>

            <View style={s.editorActions}>
              <TouchableOpacity
                style={s.cancelBtn}
                onPress={() => setIsEditorOpen(false)}
                disabled={savingNote}
              >
                <Text style={s.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={s.saveBtn}
                onPress={saveNote}
                disabled={savingNote}
              >
                <Text style={s.saveBtnText}>{savingNote ? "Saving…" : "Save Note"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

// ─── Root ────────────────────────────────────────────────────────────────────
export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  if (loading) {
    return (
      <SafeAreaView style={s.safe}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: "#858695", fontSize: 13 }}>Loading…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return session ? <Dashboard session={session} /> : <AuthScreen />;
}

// ─── Styles ──────────────────────────────────────────────────────────────────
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
  userRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 28, padding: 12, backgroundColor: "#14151d", borderRadius: 10, borderWidth: 1, borderColor: "#252630" },
  avatar: { width: 28, height: 28, borderRadius: 14, backgroundColor: "#a895ff", alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: 13, fontWeight: "700", color: "#171326" },
  userEmail: { flex: 1, fontSize: 11, color: "#c0c0d0" },
  signOutBtn: { padding: 4 },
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
  quickAddBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "#201d2d", borderWidth: 1, borderColor: "#453b6b", borderRadius: 11, paddingVertical: 13, marginTop: 16 },
  quickAddText: { color: "#c8baff", fontSize: 13, fontWeight: "600" },
  syncCard: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 16, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: "#302b4b", backgroundColor: "#191725" },
  cloud: { width: 38, height: 38, borderRadius: 10, backgroundColor: "#2c2546", alignItems: "center", justifyContent: "center" },
  syncHeading: { fontSize: 12, fontWeight: "600", color: "#f0eff7" },
  syncDesc: { fontSize: 10, color: "#a09faf", marginTop: 5, lineHeight: 15 },
  footer: { fontSize: 8, letterSpacing: 1.5, color: "#555664", marginTop: 30, textAlign: "center" },

  // Auth styles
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

  // Notes View styles
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: "#252630" },
  modalHeaderTitle: { fontSize: 17, fontWeight: "700", color: "#f4f4f5" },
  iconButton: { padding: 6 },
  searchBox: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#14151d", marginHorizontal: 16, marginVertical: 12, borderRadius: 9, borderWidth: 1, borderColor: "#252630", paddingHorizontal: 12, paddingVertical: 8 },
  searchInput: { flex: 1, color: "#f4f4f5", fontSize: 13 },
  centerBox: { flex: 1, alignItems: "center", justifyContent: "center", padding: 30, gap: 12 },
  mutedText: { color: "#858695", fontSize: 12 },
  emptyTitle: { color: "#858695", fontSize: 14, marginTop: 4 },
  primaryBtn: { backgroundColor: "#7864df", paddingHorizontal: 18, paddingVertical: 11, borderRadius: 8, marginTop: 8 },
  primaryBtnText: { color: "white", fontWeight: "600", fontSize: 13 },
  noteItem: { backgroundColor: "#14151d", borderWidth: 1, borderColor: "#262734", borderRadius: 12, padding: 14, marginBottom: 10 },
  noteItemPinned: { borderColor: "#55459b", backgroundColor: "#171524" },
  noteTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  noteItemTitle: { fontSize: 14, fontWeight: "600", color: "#f4f4f5", flex: 1, marginRight: 8 },
  noteRowActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  noteItemBody: { fontSize: 12, color: "#9a9bb0", lineHeight: 17, marginBottom: 8 },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 },
  tagBadge: { backgroundColor: "#222330", paddingHorizontal: 7, paddingVertical: 2, borderRadius: 4 },
  tagText: { color: "#a895ff", fontSize: 10 },
  noteItemDate: { fontSize: 9, color: "#666775" },

  // Editor Modal styles
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "center", padding: 20 },
  editorBox: { backgroundColor: "#13141c", borderRadius: 14, borderWidth: 1, borderColor: "#2b2c3a", padding: 20, gap: 12 },
  editorHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
  editorTitle: { fontSize: 17, fontWeight: "700", color: "#f4f4f5" },
  editorInput: { backgroundColor: "#1a1b26", borderWidth: 1, borderColor: "#2e3042", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 11, color: "#f4f4f5", fontSize: 13 },
  pinToggle: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 4 },
  checkbox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: "#45475e", alignItems: "center", justifyContent: "center" },
  checkboxChecked: { backgroundColor: "#7864df", borderColor: "#7864df" },
  pinToggleText: { color: "#c4c5d4", fontSize: 12 },
  editorActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 8 },
  cancelBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8, backgroundColor: "#22232e" },
  cancelBtnText: { color: "#c4c5d4", fontSize: 12, fontWeight: "500" },
  saveBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, backgroundColor: "#7864df" },
  saveBtnText: { color: "white", fontSize: 12, fontWeight: "600" },
});
