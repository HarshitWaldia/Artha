"use client";

import { useState, useEffect, useCallback } from "react";
import {
  BookOpen, Bookmark, CheckSquare, Cloud, FileText, Grid2X2,
  Plus, Search, Settings, Youtube, RefreshCw, LogOut, Trash2,
  Edit2, Pin, PinOff, X, AlertCircle
} from "lucide-react";
import { useAuth } from "./auth-provider";
import AuthPage from "./auth/page";
import { fetchNotes, createNote, updateNote, deleteNote } from "../lib/notes";
import type { NoteItem, NoteContent } from "@artha/shared";

const nav = [
  { label: "Overview", icon: Grid2X2 },
  { label: "Notes", icon: FileText },
  { label: "Library", icon: BookOpen },
  { label: "YouTube", icon: Youtube },
  { label: "Bookmarks", icon: Bookmark },
  { label: "Tasks", icon: CheckSquare },
  { label: "Utilities", icon: Settings },
];

export default function Home() {
  const { session, user, loading: authLoading, signOut } = useAuth();
  const [active, setActive] = useState("Overview");
  const [query, setQuery] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState("Up to date");

  // Real Notes State
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);

  // Note Modal State
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteTags, setNoteTags] = useState("");
  const [noteIsPinned, setNoteIsPinned] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Fetch real notes when user is authenticated
  const loadNotes = useCallback(async () => {
    if (!user) return;
    setNotesLoading(true);
    setNotesError(null);
    try {
      const data = await fetchNotes(user.id);
      setNotes(data);
    } catch (err: unknown) {
      setNotesError(err instanceof Error ? err.message : "Failed to load notes");
    } finally {
      setNotesLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      loadNotes();
    }
  }, [user, loadNotes]);

  if (authLoading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#0c0d12" }}>
        <p style={{ color: "#858695", fontSize: 13 }}>Loading…</p>
      </div>
    );
  }

  if (!session || !user) return <AuthPage />;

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

    const tagsArray = noteTags
      .split(",")
      .map(t => t.trim())
      .filter(Boolean);

    try {
      if (editingNote) {
        const updated = await updateNote(
          user.id,
          editingNote.id,
          {
            title: noteTitle.trim(),
            body: noteBody,
            tags: tagsArray,
            is_pinned: noteIsPinned,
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
        const created = await createNote(user.id, {
          title: noteTitle.trim(),
          body: noteBody,
          tags: tagsArray,
          is_pinned: noteIsPinned,
        });
        setNotes(prev => [created, ...prev]);
      }
      setIsEditorOpen(false);
      setStatus("Saved to cloud");
    } catch (err: unknown) {
      setEditorError(err instanceof Error ? err.message : "Error saving note");
    } finally {
      setEditorSaving(false);
    }
  };

  const handleDeleteNote = async (id: string) => {
    if (!confirm("Are you sure you want to delete this note?")) return;
    try {
      await deleteNote(user.id, id);
      setNotes(prev => prev.filter(n => n.id !== id));
      setStatus("Note deleted");
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Failed to delete note");
    }
  };

  const handleTogglePin = async (note: NoteItem) => {
    const newPinned = !note.content?.is_pinned;
    try {
      const updated = await updateNote(
        user.id,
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
      alert(err instanceof Error ? err.message : "Failed to pin note");
    }
  };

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

  const filteredNotes = notes.filter(n => {
    const q = query.toLowerCase();
    const titleMatch = n.title.toLowerCase().includes(q);
    const bodyMatch = (n.content?.body || "").toLowerCase().includes(q);
    const tagMatch = (n.tags || []).some(t => t.toLowerCase().includes(q));
    return titleMatch || bodyMatch || tagMatch;
  });

  const initials = user.email?.[0]?.toUpperCase() ?? "?";

  return (
    <main className="shell">
      {/* Sidebar */}
      <aside className="sidebar">
        <div className="brand"><b>A</b> Artha</div>
        <p className="muted tiny">WORKSPACE</p>
        {nav.map(({ label, icon: Icon }) => (
          <button
            key={label}
            className={`nav ${active === label ? "active" : ""}`}
            onClick={() => setActive(label)}
          >
            <Icon size={17} />
            <span>{label}</span>
            {label === "Notes" && notes.length > 0 && (
              <small style={{ marginLeft: "auto", background: "#252636", color: "#a895ff", padding: "2px 6px", borderRadius: 10, fontSize: 10 }}>
                {notes.length}
              </small>
            )}
          </button>
        ))}
        <div className="sidebottom">
          <div className="cloud">
            <Cloud size={18} />
            <div><b>Cloud workspace</b><small>Manual sync enabled</small></div>
          </div>
          <div className="profile">
            <span style={{ width: 28, height: 28, borderRadius: "50%", background: "#a895ff", color: "#171326", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12, flexShrink: 0 }}>
              {initials}
            </span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {user.email}
              <small>Personal account</small>
            </span>
            <button onClick={signOut} title="Sign out" style={{ marginLeft: "auto", background: "none", border: "none", color: "#555", cursor: "pointer", padding: 4 }}>
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Section */}
      <section className="main">
        <header>
          <div className="crumb">Workspace <span>/</span> {active}</div>
          <div className="topright">
            <small>● {status}</small>
            <button className="sync" onClick={sync} disabled={syncing}>
              <RefreshCw size={14} className={syncing ? "animate-spin" : ""} />
              {syncing ? "Syncing…" : "Sync Now"}
            </button>
          </div>
        </header>

        <div className="content">
          {/* Notes View */}
          {active === "Notes" ? (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
                <div>
                  <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Notes</h1>
                  <p className="intro">All notes are stored securely under your account with PostgreSQL RLS.</p>
                </div>
                <button className="btn-primary" onClick={openNewNoteModal}>
                  <Plus size={16} /> New note
                </button>
              </div>

              <div className="sectionhead">
                <label className="search" style={{ width: "100%" }}>
                  <Search size={15} />
                  <input
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="Search notes by title, content, or tag…"
                  />
                </label>
              </div>

              {notesLoading ? (
                <div className="empty-state">
                  <p>Loading your notes from Supabase…</p>
                </div>
              ) : notesError ? (
                <div className="empty-state" style={{ color: "#ff969e" }}>
                  <AlertCircle size={28} />
                  <p>{notesError}</p>
                  <button className="btn-secondary" onClick={loadNotes}>Retry</button>
                </div>
              ) : filteredNotes.length === 0 ? (
                <div className="empty-state">
                  <FileText size={36} color="#454659" />
                  <p>{query ? "No notes matching your search." : "You have no notes yet."}</p>
                  <button className="btn-primary" onClick={openNewNoteModal}>
                    <Plus size={15} /> Create your first note
                  </button>
                </div>
              ) : (
                <div className="notes-grid">
                  {filteredNotes.map(note => {
                    const isPinned = Boolean(note.content?.is_pinned);
                    return (
                      <div key={note.id} className={`note-card ${isPinned ? "pinned" : ""}`}>
                        <div className="note-header">
                          <h3 className="note-card-title">{note.title}</h3>
                          <button
                            className={`icon-btn ${isPinned ? "active" : ""}`}
                            title={isPinned ? "Unpin note" : "Pin note"}
                            onClick={() => handleTogglePin(note)}
                          >
                            {isPinned ? <Pin size={15} /> : <PinOff size={15} />}
                          </button>
                        </div>

                        {note.content?.body ? (
                          <p className="note-card-body">{note.content.body}</p>
                        ) : (
                          <p className="note-card-body" style={{ fontStyle: "italic", color: "#616275" }}>
                            No additional content
                          </p>
                        )}

                        {note.tags && note.tags.length > 0 && (
                          <div className="note-tags">
                            {note.tags.map(tag => (
                              <span key={tag} className="tag-badge">#{tag}</span>
                            ))}
                          </div>
                        )}

                        <div className="note-footer">
                          <span className="note-time">
                            {new Date(note.updated_at).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          <div className="note-actions">
                            <button
                              className="icon-btn"
                              title="Edit note"
                              onClick={() => openEditNoteModal(note)}
                            >
                              <Edit2 size={13} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Delete note"
                              onClick={() => handleDeleteNote(note.id)}
                            >
                              <Trash2 size={13} color="#ff969e" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : active === "Overview" ? (
            /* Overview View */
            <div>
              <div className="eyebrow">YOUR PERSONAL WORKSPACE</div>
              <h1>Everything you save,<br /><em>all in one place.</em></h1>
              <p className="intro">Capture ideas, collect knowledge, and pick up where you left off.</p>

              <div className="quick">
                {[
                  { title: "New note", sub: "Capture a thought", icon: FileText, c: "purple", action: openNewNoteModal },
                  { title: "Add a book", sub: "Keep it in your library", icon: BookOpen, c: "blue", action: () => setStatus("Library uploads coming soon") },
                  { title: "Save a video", sub: "Watch it when ready", icon: Youtube, c: "red", action: () => setStatus("YouTube module coming soon") },
                  { title: "Save a link", sub: "Keep useful websites", icon: Bookmark, c: "green", action: () => setStatus("Bookmarks module coming soon") },
                ].map(({ title, sub, icon: Icon, c, action }) => (
                  <button className="quickcard" key={title} onClick={action}>
                    <span className={`icon ${c}`}><Icon size={19} /></span>
                    <b>{title}</b><small>{sub}</small>
                    <Plus className="plus" size={15} />
                  </button>
                ))}
              </div>

              <div className="sectionhead">
                <div>
                  <h2>Recent Notes</h2>
                  <p>Your saved thoughts and ideas</p>
                </div>
                <button className="btn-secondary" onClick={() => setActive("Notes")}>
                  View all notes ({notes.length}) →
                </button>
              </div>

              {notes.length === 0 ? (
                <div className="empty-state" style={{ background: "#12131a", borderRadius: 12, border: "1px solid #282934", padding: "40px 20px" }}>
                  <FileText size={30} color="#454659" />
                  <p>No notes saved yet. Capture your first idea!</p>
                  <button className="btn-primary" onClick={openNewNoteModal}>
                    <Plus size={15} /> Create a note
                  </button>
                </div>
              ) : (
                <div className="list">
                  {notes.slice(0, 5).map(note => (
                    <button
                      key={note.id}
                      className="item"
                      onClick={() => {
                        setActive("Notes");
                        openEditNoteModal(note);
                      }}
                    >
                      <span className="icon purple"><FileText size={18} /></span>
                      <span className="itemtext">
                        <b>{note.title}</b>
                        <small>{note.content?.body || "No preview text"} · {new Date(note.updated_at).toLocaleDateString()}</small>
                      </span>
                      {note.content?.is_pinned && <label className="pill" style={{ color: "#a895ff", borderColor: "#55459b" }}>PINNED</label>}
                      <label className="pill">NOTE</label>
                      <span>↗</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="banner">
                <Cloud size={22} />
                <div>
                  <b>Your library, everywhere.</b>
                  <p>All notes are synced with your private PostgreSQL database.</p>
                </div>
                <button onClick={sync}>Sync workspace →</button>
              </div>

              <footer>ARTHA · FIND MEANING IN EVERYTHING</footer>
            </div>
          ) : (
            /* Other tabs placeholder */
            <div style={{ textAlign: "center", padding: "80px 20px" }}>
              <h2>{active} Module</h2>
              <p style={{ color: "#858695", marginTop: 8 }}>This module will be connected in subsequent phases according to our MVP roadmap.</p>
              <button className="btn-secondary" style={{ marginTop: 20 }} onClick={() => setActive("Notes")}>
                Go to Notes
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Note Editor Modal */}
      {isEditorOpen && (
        <div className="modal-overlay" onClick={() => !editorSaving && setIsEditorOpen(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 className="modal-title">{editingNote ? "Edit Note" : "New Note"}</h2>
              <button
                className="icon-btn"
                onClick={() => setIsEditorOpen(false)}
                disabled={editorSaving}
              >
                <X size={18} />
              </button>
            </div>

            {editorError && (
              <div style={{ background: "#2e181c", border: "1px solid #5a282f", color: "#ff969e", padding: "8px 12px", borderRadius: 8, fontSize: 12 }}>
                {editorError}
              </div>
            )}

            <form onSubmit={handleSaveNote} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <input
                className="modal-input"
                placeholder="Note title *"
                value={noteTitle}
                onChange={e => setNoteTitle(e.target.value)}
                autoFocus
                disabled={editorSaving}
              />

              <textarea
                className="modal-textarea"
                placeholder="Write your note body or markdown here…"
                value={noteBody}
                onChange={e => setNoteBody(e.target.value)}
                disabled={editorSaving}
              />

              <input
                className="modal-input"
                placeholder="Tags (comma separated, e.g. work, ideas)"
                value={noteTags}
                onChange={e => setNoteTags(e.target.value)}
                disabled={editorSaving}
              />

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={noteIsPinned}
                  onChange={e => setNoteIsPinned(e.target.checked)}
                  disabled={editorSaving}
                  style={{ accentColor: "#7864df", width: 16, height: 16 }}
                />
                <span>Pin this note to the top</span>
              </label>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setIsEditorOpen(false)}
                  disabled={editorSaving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={editorSaving}
                >
                  {editorSaving ? "Saving…" : editingNote ? "Save Changes" : "Create Note"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
