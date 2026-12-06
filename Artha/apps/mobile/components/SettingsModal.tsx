import React, { useEffect, useState } from "react";
import {
  Alert,
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import type { User } from "@supabase/supabase-js";
import { ArrowLeft, Cloud, LogOut, RefreshCw, Trash2, User as UserIcon } from "lucide-react-native";
import {
  fetchUserProfile,
  saveUserDisplayName,
  type SupabaseClientLike,
  type SyncStatus,
} from "@artha/shared";
import { supabase } from "../lib/supabase";

export function SettingsModal({
  visible,
  onClose,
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
  visible: boolean;
  onClose: () => void;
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
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setLoading(true);
    fetchUserProfile(supabase as unknown as SupabaseClientLike, user.id)
      .then((profile) => {
        if (active) setDisplayName(profile.display_name || "");
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [visible, user.id]);

  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      await saveUserDisplayName(
        supabase as unknown as SupabaseClientLike,
        user.id,
        displayName
      );
      Alert.alert("Saved", "Profile display name updated.");
    } catch (err: unknown) {
      Alert.alert("Error", err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = () => {
    const msg =
      pendingCount > 0
        ? `You have ${pendingCount} unsynced local change(s) that will be permanently discarded. Continue?`
        : "Clear local AsyncStorage cache? Cloud data stays safe in Supabase and can be re-pulled via Sync Now.";
    Alert.alert("Clear Local Cache", msg, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Clear",
        style: "destructive",
        onPress: async () => {
          await onClearCache();
        },
      },
    ]);
  };

  return (
    <Modal visible={visible} animationType="slide">
      <SafeAreaView style={st.safe}>
        <View style={st.header}>
          <TouchableOpacity onPress={onClose} style={st.iconBtn}>
            <ArrowLeft size={20} color="#f4f4f5" />
          </TouchableOpacity>
          <Text style={st.headerTitle}>Settings</Text>
          <View style={{ width: 32 }} />
        </View>

        <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
          <View style={st.card}>
            <View style={st.cardHead}>
              <UserIcon size={17} color="#a895ff" />
              <Text style={st.cardTitle}>Account &amp; Profile</Text>
            </View>
            <Text style={st.metaText}>Signed in as {user.email}</Text>
            <TextInput
              style={st.input}
              placeholder={loading ? "Loading profile…" : "Display name"}
              placeholderTextColor="#666"
              value={displayName}
              onChangeText={setDisplayName}
              editable={!saving}
            />
            <View style={st.row}>
              <TouchableOpacity style={st.primaryBtn} onPress={handleSaveProfile} disabled={saving}>
                <Text style={st.primaryBtnText}>{saving ? "Saving…" : "Save Profile"}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={st.dangerBtn} onPress={onSignOut}>
                <LogOut size={14} color="#ff969e" />
                <Text style={st.dangerBtnText}>Sign out</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={st.card}>
            <View style={st.cardHead}>
              <Cloud size={17} color="#8bc5ff" />
              <Text style={st.cardTitle}>Manual Sync &amp; Local Cache</Text>
            </View>
            <Text style={st.metaText}>Status: {syncStatus.replace("_", " ")}</Text>
            <Text style={st.metaText}>Device ID: {deviceId || "—"}</Text>
            <Text style={st.metaText}>
              Last synced: {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : "Never"}
            </Text>
            <Text style={st.metaText}>Pending changes: {pendingCount}</Text>
            <Text style={st.metaText}>Unresolved conflicts: {conflictsCount}</Text>
            <Text style={st.metaText}>Cached items: {cachedItemsCount}</Text>
            <View style={st.row}>
              <TouchableOpacity style={st.primaryBtn} onPress={onSyncNow} disabled={syncStatus === "syncing"}>
                <RefreshCw size={14} color="#fff" />
                <Text style={st.primaryBtnText}>{syncStatus === "syncing" ? "Syncing…" : "Sync Now"}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={st.dangerBtn} onPress={handleClearCache}>
                <Trash2 size={14} color="#ff969e" />
                <Text style={st.dangerBtnText}>Clear cache</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#0c0d12" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: "#252630" },
  headerTitle: { fontSize: 17, fontWeight: "700", color: "#f4f4f5" },
  iconBtn: { padding: 6 },
  body: { padding: 16, gap: 16 },
  card: { backgroundColor: "#14151d", borderWidth: 1, borderColor: "#282934", borderRadius: 14, padding: 16, gap: 10 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 },
  cardTitle: { fontSize: 15, fontWeight: "700", color: "#f4f4f5" },
  metaText: { fontSize: 12, color: "#c4c5d4" },
  input: { backgroundColor: "#1a1b26", borderWidth: 1, borderColor: "#2e3042", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 11, color: "#f4f4f5", fontSize: 13 },
  row: { flexDirection: "row", gap: 10, flexWrap: "wrap", marginTop: 4 },
  primaryBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#7864df", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
  primaryBtnText: { color: "#fff", fontSize: 12, fontWeight: "600" },
  dangerBtn: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: "#5e262c", backgroundColor: "#2b1619", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 8 },
  dangerBtnText: { color: "#ff969e", fontSize: 12, fontWeight: "600" },
});
