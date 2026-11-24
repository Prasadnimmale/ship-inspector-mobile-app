import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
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
import { loginApi, changePasswordApi, ApiError } from '../services/api';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const MIN_LEN = 8; // ResetPasswordDto: "New password (min 8 chars)"

/**
 * Change Password.
 *
 * The backend only exposes PATCH /users/{id}/reset-password with a body of
 * { newPassword } — it has no "current password" field. So the app proves the
 * caller knows the current password by re-authenticating against
 * POST /auth/login first, then performs the reset for the signed-in user only.
 */
export default function ChangePasswordScreen({ navigation }) {
  const { token, inspector } = useInspection();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState({ current: false, next: false, confirm: false });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const setField = (key, value) => {
    if (key === 'current') setCurrent(value);
    else if (key === 'next') setNext(value);
    else setConfirm(value);
  };
  const toggle = (key) => setShow((s) => ({ ...s, [key]: !s[key] }));

  function validate() {
    const e = {};
    if (!current) e.current = 'Enter your current password.';
    if (!next) e.next = 'Enter a new password.';
    else if (next.length < MIN_LEN) e.next = `Use at least ${MIN_LEN} characters.`;
    else if (next === current) e.next = 'The new password must be different from the current one.';
    if (!confirm) e.confirm = 'Re-enter the new password.';
    else if (confirm !== next) e.confirm = 'The passwords do not match.';
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function submit() {
    setError('');
    if (!validate()) return;

    setSaving(true);
    try {
      try {
        await loginApi(inspector?.email, current);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          setErrors((prev) => ({ ...prev, current: 'Current password is incorrect.' }));
          setSaving(false);
          return;
        }
        throw e;
      }

      await changePasswordApi(token, inspector?.id, next);

      Alert.alert('Password changed', 'Your password has been updated. Use it the next time you log in.', [
        { text: 'OK', onPress: () => navigation.goBack() },
      ]);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        setError('Your account is not allowed to change this password (403). Ask an administrator for help.');
      } else if (e instanceof ApiError && e.status === 401) {
        setError('Your session has expired. Please log in again.');
      } else {
        setError(e instanceof ApiError ? e.message : 'Could not change your password.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (!token || inspector?.id == null) {
    return (
      <View style={styles.flex}>
        <AppBar title="Change Password" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading…</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <AppBar title="Change Password" onBack={() => navigation.goBack()} />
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
          <View style={styles.banner}>
            <Feather name="shield" size={16} color={BLUE} />
            <Text style={styles.bannerText}>
              For your security, confirm your current password before choosing a new one.
            </Text>
          </View>

          <View style={styles.formCard}>
            <Input
              label="Current Password"
              placeholder="Enter current password"
              secureTextEntry={!show.current}
              value={current}
              onChangeText={(v) => setField('current', v)}
              error={errors.current}
              autoCapitalize="none"
              autoCorrect={false}
              left={<Feather name="lock" size={18} color="#5B9BD5" />}
              right={<EyeToggle on={show.current} onPress={() => toggle('current')} />}
            />
            <Input
              label="New Password"
              placeholder={`At least ${MIN_LEN} characters`}
              secureTextEntry={!show.next}
              value={next}
              onChangeText={(v) => setField('next', v)}
              error={errors.next}
              autoCapitalize="none"
              autoCorrect={false}
              left={<Feather name="key" size={18} color="#5B9BD5" />}
              right={<EyeToggle on={show.next} onPress={() => toggle('next')} />}
            />
            <Input
              label="Confirm New Password"
              placeholder="Re-enter the new password"
              secureTextEntry={!show.confirm}
              value={confirm}
              onChangeText={(v) => setField('confirm', v)}
              error={errors.confirm}
              autoCapitalize="none"
              autoCorrect={false}
              left={<Feather name="key" size={18} color="#5B9BD5" />}
              right={<EyeToggle on={show.confirm} onPress={() => toggle('confirm')} />}
            />
          </View>

          <View style={styles.rules}>
            <Rule ok={next.length >= MIN_LEN} text={`At least ${MIN_LEN} characters`} />
            <Rule ok={!!confirm && confirm === next} text="Both passwords match" />
            <Rule ok={!!next && next !== current} text="Different from the current password" />
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={15} color="#E5484D" />
              <Text style={styles.errorBoxText}>{error}</Text>
            </View>
          ) : null}

          <Button title="Change Password" onPress={submit} loading={saving} style={styles.saveBtn} />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function EyeToggle({ on, onPress }) {
  return (
    <TouchableOpacity onPress={onPress} hitSlop={12} accessibilityRole="button" accessibilityLabel={on ? 'Hide password' : 'Show password'}>
      <Feather name={on ? 'eye' : 'eye-off'} size={20} color="#8A94A8" />
    </TouchableOpacity>
  );
}

function Rule({ ok, text }) {
  return (
    <View style={styles.ruleRow}>
      <Feather name={ok ? 'check-circle' : 'circle'} size={14} color={ok ? '#16A34A' : '#B4BECD'} />
      <Text style={[styles.ruleText, ok && styles.ruleTextOk]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  center: { flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  centerText: { fontFamily: FONT_FAMILY.regular, color: GRAY, marginTop: 10, fontSize: 14 },

  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF4FF',
    borderWidth: 1,
    borderColor: '#D6E2FF',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  bannerText: { flex: 1, fontFamily: FONT_FAMILY.regular, color: '#2B4A7A', fontSize: 13, lineHeight: 18, marginLeft: 10 },

  formCard: {
    backgroundColor: '#FBFCFE',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D6E2FF',
    padding: 12,
  },

  rules: { marginTop: 14, paddingHorizontal: 4 },
  ruleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  ruleText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginLeft: 8 },
  ruleTextOk: { fontFamily: FONT_FAMILY.semiBold, color: '#16A34A' },

  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF1F1',
    borderWidth: 1,
    borderColor: '#FFD2D2',
    borderRadius: 10,
    padding: 10,
    marginTop: 14,
  },
  errorBoxText: { fontFamily: FONT_FAMILY.regular, color: '#E5484D', fontSize: 13, marginLeft: 8, flex: 1 },

  saveBtn: { backgroundColor: BLUE, marginTop: 18 },
});
