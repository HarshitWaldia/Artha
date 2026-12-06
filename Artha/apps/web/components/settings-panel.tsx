"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Cloud, LogOut, RefreshCw, Shield, Trash2, User as UserIcon } from "lucide-react";
import {
  fetchUserProfile,
  saveUserDisplayName,
  type SupabaseClientLike,
  type SyncStatus,
} from "@artha/shared";
import { supabase } from "../lib/supabase";

export function SettingsPanel({
  user,
  deviceId,
  syncStatus,
  lastSyncedAt,
  pendingCount,
  conflictsCount,
  cachedItemsCount,
  onSyncNow,
  onClearCache,
  onSignOut,
}: {
  user: User;
  deviceId: string;
  syncStatus: SyncStatus;
  lastSyncedAt: string | null;
  pendingCount: number;
  conflictsCount: number;
  cachedItemsCount: number;
  onSyncNow: () => void;
  onClearCache: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState("");
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    let active = true;
    setProfileLoading(true);
    fetchUserProfile(supabase as unknown as SupabaseClientLike, user.id)
      .then((profile) => {
        if (!active) return;
        setDisplayName(profile.display_name || "");
      })
      .catch(() => {
        // Offline or network unavailable — keep input editable
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    setProfileError(null);
    setProfileStatus(null);
    try {
      await saveUserDisplayName(
        supabase as unknown as SupabaseClientLike,
        user.id,
        displayName
      );
      setProfileStatus("Profile updated.");
    } catch (err: unknown) {
      setProfileError(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setProfileSaving(false);
    }
  };

  const handleClearCache = async () => {
    const warning =
      pendingCount > 0
        ? `You have ${pendingCount} unsynced local change(s) that will be permanently discarded. Continue?`
        : "Clear local IndexedDB cache? Your synced cloud data remains safe in Supabase and can be re-pulled via Sync Now.";
    if (!confirm(warning)) return;
    setClearingCache(true);
    try {
      await onClearCache();
    } finally {
      setClearingCache(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 22 }}>
        <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Settings</h1>
        <p className="intro">Account profile, manual sync diagnostics, local cache, and session controls.</p>
      </div>

      <div className="util-grid">
        <div className="util-card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <UserIcon size={17} color="#a895ff" />
            <h2 className="note-card-title">Account &amp; Profile</h2>
          </div>

          <p className="intro" style={{ marginBottom: 12 }}>
            Signed in as <strong style={{ color: "#f4f4f5" }}>{user.email}</strong>
          </p>

          <form onSubmit={handleSaveProfile} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <label className="muted tiny" style={{ paddingLeft: 0 }} htmlFor="settings-display-name">
              DISPLAY NAME
            </label>
            <input
              id="settings-display-name"
              className="modal-input"
              placeholder={profileLoading ? "Loading profile…" : "Your display name"}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={profileSaving}
              maxLength={80}
            />
            {profileError && <p className="auth-error">{profileError}</p>}
            {profileStatus && <p className="auth-message">{profileStatus}</p>}
            <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
              <button type="submit" className="btn-primary" disabled={profileSaving}>
                {profileSaving ? "Saving…" : "Save Profile"}
              </button>
              <button
                type="button"
                className="btn-danger"
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                onClick={onSignOut}
              >
                <LogOut size={13} /> Sign out
              </button>
            </div>
          </form>
        </div>

        <div className="util-card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Cloud size={17} color="#8bc5ff" />
            <h2 className="note-card-title">Manual Sync &amp; Local Cache</h2>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12, color: "#c4c5d4", marginBottom: 14 }}>
            <div>Status: <strong style={{ color: "#f4f4f5" }}>{syncStatus.replace("_", " ")}</strong></div>
            <div>Device ID: <code style={{ fontSize: 11, color: "#a895ff" }}>{deviceId || "—"}</code></div>
            <div>
              Last synced:{" "}
              <strong style={{ color: "#f4f4f5" }}>
                {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : "Never"}
              </strong>
            </div>
            <div>Pending changes: <strong style={{ color: pendingCount > 0 ? "#f1c27d" : "#8ed8ad" }}>{pendingCount}</strong></div>
            <div>Unresolved conflicts: <strong style={{ color: conflictsCount > 0 ? "#ff969e" : "#8ed8ad" }}>{conflictsCount}</strong></div>
            <div>Cached items on this device: <strong style={{ color: "#f4f4f5" }}>{cachedItemsCount}</strong></div>
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-primary"
              onClick={onSyncNow}
              disabled={syncStatus === "syncing"}
            >
              <RefreshCw size={13} /> {syncStatus === "syncing" ? "Syncing…" : "Sync Now"}
            </button>
            <button
              type="button"
              className="btn-danger"
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              onClick={handleClearCache}
              disabled={clearingCache}
            >
              <Trash2 size={13} /> {clearingCache ? "Clearing…" : "Clear local cache"}
            </button>
          </div>
        </div>

        <div className="util-card">
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
            <Shield size={17} color="#8ed8ad" />
            <h2 className="note-card-title">Keyboard Shortcuts &amp; Privacy</h2>
          </div>
          <p className="intro" style={{ lineHeight: 1.6 }}>
            • Press <code>Ctrl+K</code> (or <code>/</code>) anywhere to focus Global Search.<br />
            • Press <code>Esc</code> to close open modals or readers.<br />
            • All workspace records and files are scoped by PostgreSQL Row-Level Security and private storage policies.
          </p>
        </div>
      </div>
    </div>
  );
}
