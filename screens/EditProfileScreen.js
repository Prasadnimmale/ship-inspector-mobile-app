import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import Input from '../components/Input';
import Button from '../components/Button';
import { useInspection } from '../services/InspectionContext';
import {
  fetchAccountApi,
  accountToForm,
  updateProfileApi,
  fetchProfileApi,
  ApiError,
} from '../services/api';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const CARD_BORDER = '#D6E2FF';

const FIELDS = [
  { key: 'fullName', label: 'Full Name', icon: 'user', autoCapitalize: 'words', required: true },
  { key: 'phone', label: 'Phone', icon: 'phone', keyboardType: 'phone-pad' },
  { key: 'address', label: 'Address', icon: 'map-pin', autoCapitalize: 'sentences' },
  { key: 'city', label: 'City', icon: 'home', autoCapitalize: 'words' },
  { key: 'state', label: 'State', icon: 'map', autoCapitalize: 'words' },
  { key: 'pincode', label: 'PIN / Postal Code', icon: 'hash', keyboardType: 'number-pad' },
  { key: 'country', label: 'Country', icon: 'globe', autoCapitalize: 'words' },
];

/**
 * Edit Profile — reads the full user record from GET /auth/profile and saves the
 * changed fields with PUT /users/{id} (UpdateUserDto). Email is shown read-only
 * because the DTO has no email field, so the backend cannot change it.
 */
export default function EditProfileScreen({ navigation }) {
  const { token, inspector, setInspector } = useInspection();

  const [form, setForm] = useState(null);
  const [original, setOriginal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const load = useCallback(async () => {
    if (!token) {
      setLoading(false);
      setError('Your session has expired. Please log in again.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const user = await fetchAccountApi(token);
      const f = accountToForm(user);
      setForm(f);
      setOriginal(f);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load your profile.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  function validate() {
    const errs = {};
    if (!form.fullName || !form.fullName.trim()) errs.fullName = 'Full name is required.';
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function changedPatch() {
    const patch = {};
    FIELDS.forEach(({ key }) => {
      const next = (form[key] ?? '').trim();
      const prev = (original?.[key] ?? '').trim();
      if (next !== prev) patch[key] = next;
    });
    return patch;
  }

  async function save() {
    if (!validate()) return;
    const patch = changedPatch();
    if (Object.keys(patch).length === 0) {
      Alert.alert('No changes', 'You have not changed anything yet.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await updateProfileApi(token, inspector?.id, patch);
      try {
        const fresh = await fetchProfileApi(token);
        if (fresh) setInspector(fresh);
      } catch {
        // Profile refresh is best-effort.
      }
      Alert.alert('Profile updated', 'Your profile details have been saved.', [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        setError('Your account is not allowed to update this profile (403). Ask an administrator to update it for you.');
      } else {
        setError(e instanceof ApiError ? e.message : 'Could not save your profile.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.flex}>
        <AppBar title="Edit Profile" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading your profile…</Text>
        </View>
      </View>
    );
  }

  if (!form) {
    return (
      <View style={styles.flex}>
        <AppBar title="Edit Profile" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Feather name="alert-circle" size={34} color="#E5484D" />
          <Text style={styles.errorText}>{error || 'Could not load your profile.'}</Text>
          <Button title="Retry" variant="secondary" onPress={load} style={styles.retry} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <AppBar title="Edit Profile" onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.intro}>
            Update your contact details. Changes are saved to your account on the SHIP server.
          </Text>

          <View style={styles.card}>
            <ReadOnlyRow icon="mail" label="Email" value={inspector?.email} note="Email cannot be changed" />
            <View style={styles.divider} />
            <ReadOnlyRow icon="shield" label="Role" value={inspector?.role} />
          </View>

          <Text style={styles.sectionTitle}>Profile Details</Text>
          <View style={styles.formCard}>
            {FIELDS.map((f) => (
              <Input
                key={f.key}
                label={f.label}
                value={form[f.key]}
                onChangeText={(v) => setField(f.key, v)}
                error={fieldErrors[f.key]}
                placeholder={`Enter ${f.label.toLowerCase()}`}
                keyboardType={f.keyboardType}
                autoCapitalize={f.autoCapitalize}
                autoCorrect={false}
                left={<Feather name={f.icon} size={18} color="#5B9BD5" />}
              />
            ))}
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={15} color="#E5484D" />
              <Text style={styles.errorBoxText}>{error}</Text>
            </View>
          ) : null}

          <Button title="Save Changes" onPress={save} loading={saving} style={styles.saveBtn} />
          <Button
            title="Cancel"
            variant="secondary"
            onPress={() => navigation.goBack()}
            disabled={saving}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function ReadOnlyRow({ icon, label, value, note }) {
  return (
    <View style={styles.roRow}>
      <View style={styles.roIcon}>
        <Feather name={icon} size={16} color={BLUE} />
      </View>
      <View style={styles.roText}>
        <Text style={styles.roLabel}>{label}</Text>
        <Text style={styles.roValue} numberOfLines={1}>{value || '—'}</Text>
        {note ? <Text style={styles.roNote}>{note}</Text> : null}
      </View>
      <Feather name="lock" size={14} color="#B4BECD" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },

  center: { flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', padding: 24 },
  centerText: { fontFamily: FONT_FAMILY.regular, color: GRAY, marginTop: 10, fontSize: 14 },
  errorText: { fontFamily: FONT_FAMILY.medium, color: '#E5484D', marginTop: 12, fontSize: 14, textAlign: 'center' },
  retry: { marginTop: 16, paddingHorizontal: 32 },

  intro: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, lineHeight: 19, marginBottom: 14 },

  card: {
    backgroundColor: '#F4F7FF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 14,
  },
  divider: { height: 1, backgroundColor: '#E3EAFB' },
  roRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  roIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E8F0FE',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  roText: { flex: 1 },
  roLabel: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY },
  roValue: { fontFamily: FONT_FAMILY.semiBold, fontSize: 15, color: NAVY, marginTop: 1 },
  roNote: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#8A94A8', marginTop: 2 },

  sectionTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 15, color: NAVY, marginTop: 22, marginBottom: 6 },
  formCard: {
    backgroundColor: '#FBFCFE',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 12,
  },

  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF1F1',
    borderWidth: 1,
    borderColor: '#FFD2D2',
    borderRadius: 10,
    padding: 10,
    marginTop: 12,
  },
  errorBoxText: { fontFamily: FONT_FAMILY.regular, color: '#E5484D', fontSize: 13, marginLeft: 8, flex: 1 },

  saveBtn: { backgroundColor: BLUE, marginTop: 18 },
});
