import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { GRADE_ORDER, GRADE_META, normalizeGrade } from '../services/grades';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BORDER = '#E3EAFB';

/**
 * One checklist question.
 *
 * The question itself comes from the backend (the checklist the server assigned
 * to the job), so this component only renders what it is given - there is no
 * built-in list of items any more.
 *
 * Answer words are the backend's own grade enum (RED | AMBER | GREEN | NA).
 * Tapping the card opens remarks/photo for the item.
 *
 * `onGrade(grade)` records the answer; `onPress` opens the detail screen.
 * `syncState` shows whether the answer reached the server:
 *   'saving' | 'synced' | 'error'
 */
export default function ChecklistItem({ item, value, onGrade, onPress, syncState, disabled = false }) {
  const status = value?.status || null;
  const current = normalizeGrade(status);
  const hasRemark = !!value?.remark?.trim();
  const hasPhoto = !!value?.photo;

  return (
    <View style={styles.card}>
      <TouchableOpacity
        style={[styles.head, disabled && styles.disabled]}
        onPress={onPress}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={`${item.name}. ${disabled ? 'View' : 'Open'} remarks and photo.`}
      >
        <View style={styles.iconBox}>
          <Feather name="check-square" size={20} color="#1879D6" />
        </View>
        <View style={styles.info}>
          <Text style={styles.name}>{item.name}</Text>
          {item.detail ? <Text style={styles.detail}>{item.detail}</Text> : null}
          {item.sectionName ? <Text style={styles.section}>{item.sectionName}</Text> : null}
        </View>
        <Feather name="chevron-right" size={18} color="#B4BECD" />
      </TouchableOpacity>

      <View style={styles.btnRow}>
        {GRADE_ORDER.map((g) => {
          const meta = GRADE_META[g];
          const active = current === g;
          return (
            <TouchableOpacity
              key={g}
              style={[
                styles.gradeBtn,
                disabled && styles.disabled,
                { borderColor: active ? meta.solid : meta.border, backgroundColor: active ? meta.solid : meta.bg },
              ]}
              onPress={() => onGrade(g)}
              disabled={disabled}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${item.name}: mark ${meta.label}`}
            >
              <Feather name={meta.icon} size={13} color={active ? '#FFFFFF' : meta.fg} />
              <Text style={[styles.gradeText, { color: active ? '#FFFFFF' : meta.fg }]} numberOfLines={1}>
                {meta.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.footRow}>
        <View style={styles.flag}>
          <Feather name="message-square" size={11} color={hasRemark ? '#1879D6' : '#9AA6BC'} />
          <Text style={[styles.flagText, hasRemark && styles.flagOn]} numberOfLines={1}>
            {hasRemark ? 'Remark added' : 'No remark'}
          </Text>
        </View>
        <View style={styles.flag}>
          <Feather name="camera" size={11} color={hasPhoto ? '#1879D6' : '#9AA6BC'} />
          <Text style={[styles.flagText, hasPhoto && styles.flagOn]} numberOfLines={1}>
            {hasPhoto ? 'Photo attached' : 'No photo'}
          </Text>
        </View>
        <TouchableOpacity
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={`${disabled ? 'View' : 'Add'} remark or photo for ${item.name}`}
        >
          <Text style={styles.edit}>{disabled ? 'View details' : 'Add details'}</Text>
        </TouchableOpacity>
      </View>

      {syncState === 'saving' ? (
        <Text style={styles.syncSaving}>Saving to the server…</Text>
      ) : null}
      {syncState === 'error' ? (
        <Text style={styles.syncError}>Not saved on the server yet — it will be sent when the connection is back.</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 12,
    marginVertical: 6,
    shadowColor: NAVY,
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  head: { flexDirection: 'row', alignItems: 'center' },
  disabled: { opacity: 0.55 },
  iconBox: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#EAF2FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { flex: 1, marginHorizontal: 10 },
  name: { fontFamily: FONT_FAMILY.extraBold, fontSize: 15, color: NAVY },
  detail: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, marginTop: 2, lineHeight: 16 },
  section: { fontFamily: FONT_FAMILY.bold, fontSize: 11, color: '#8A94A8', marginTop: 3 },

  btnRow: { flexDirection: 'row', gap: 6, marginTop: 12 },
  gradeBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderWidth: 1,
    borderRadius: 9,
    paddingVertical: 8,
  },
  gradeText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 10.5, letterSpacing: 0.2 },

  footRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 },
  flag: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  flagText: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#9AA6BC' },
  flagOn: { fontFamily: FONT_FAMILY.bold, color: '#1879D6' },
  edit: { marginLeft: 'auto', fontFamily: FONT_FAMILY.extraBold, fontSize: 11.5, color: '#0B5CFF' },

  syncSaving: { fontFamily: FONT_FAMILY.bold, fontSize: 11, color: '#B26A00', marginTop: 8 },
  syncError: { fontFamily: FONT_FAMILY.bold, fontSize: 11, color: '#E5484D', marginTop: 8 },
});
