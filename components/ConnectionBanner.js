import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useInspection } from '../services/InspectionContext';
import { FONT_FAMILY } from '../theme/typography';

const DANGER_BG = '#FFF5F5';
const DANGER_BORDER = '#FFD2D2';
const DANGER_FG = '#B42318';

/**
 * Connection error banner.
 *
 * Shows a real, honest error when the backend cannot be reached — never sample
 * or cached data. It renders nothing while the backend answers (or before the
 * first probe has run), so it can sit on any screen safely.
 *
 * `onRetry` lets a screen trigger its own reload as well as the connectivity
 * re-probe; without it the banner just re-probes.
 */
export default function ConnectionBanner({ onRetry, style }) {
  const { backendStatus, checkingBackend, checkBackend } = useInspection();
  if (backendStatus !== 'offline') return null;

  async function retry() {
    await checkBackend();
    if (onRetry) await onRetry();
  }

  return (
    <View style={[styles.wrap, style]}>
      <View style={styles.iconCircle}>
        <Feather name="wifi-off" size={13} color={DANGER_FG} />
      </View>

      <View style={styles.textWrap}>
        <Text style={styles.title}>Cannot reach the server</Text>
        <Text style={styles.sub} numberOfLines={2}>
          Data could not be loaded from the backend. Check the connection and try again — nothing is shown in its place.
        </Text>
      </View>

      <TouchableOpacity
        style={styles.retry}
        onPress={retry}
        disabled={checkingBackend}
        accessibilityRole="button"
        accessibilityLabel="Retry connecting to the backend"
      >
        {checkingBackend ? (
          <ActivityIndicator size="small" color={DANGER_FG} />
        ) : (
          <>
            <Feather name="refresh-cw" size={12} color={DANGER_FG} />
            <Text style={styles.retryText}>Retry</Text>
          </>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: DANGER_BG,
    borderWidth: 1,
    borderColor: DANGER_BORDER,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  iconCircle: {
    width: 26, height: 26, borderRadius: 13,
    backgroundColor: '#FFE3E3',
    alignItems: 'center', justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  title: { fontFamily: FONT_FAMILY.extraBold, fontSize: 12.5, color: DANGER_FG, letterSpacing: 0.3 },
  sub: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: '#9B2C2C', marginTop: 2, lineHeight: 15 },
  retry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFE3E3',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 74,
    justifyContent: 'center',
  },
  retryText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11.5, color: DANGER_FG },
});
