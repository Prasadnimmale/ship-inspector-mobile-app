import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity, Alert } from 'react-native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import Button from '../components/Button';
import Header from '../components/Header';
import { useInspection } from '../services/InspectionContext';
import { GRADE_ORDER, GRADE_META, normalizeGrade, needsEvidence } from '../services/grades';
import { checklistIsReadOnly, inspectionEditLock } from '../services/inspectionRules';
import { FONT_FAMILY } from '../theme/typography';

/**
 * Remarks for one checklist item.
 *
 * The remark is the backend's `observationNotes` on the item's response, so it
 * is written to the server as soon as it is saved
 * (POST /api/v1/mobile/inspector/save-response).
 */
export default function RemarksScreen({ navigation, route }) {
  const { checklist, checklistMeta, items, setGrade, setRemark, job, selectedShip } = useInspection();
  const itemId = route.params?.itemId;
  const item = items.find((i) => i.id === itemId);
  const saved = checklist[itemId] || {};
  const [text, setText] = useState(saved.remark || '');
  const [measurementReading, setMeasurementReading] = useState(saved.measurementReading || '');
  const [saving, setSaving] = useState(false);
  const allowLeaveRef = useRef(false);

  const current = item ? normalizeGrade(checklist[itemId] && checklist[itemId].status) : null;
  const readOnly = checklistIsReadOnly(job || selectedShip, checklistMeta);
  const readOnlyReason =
    checklistMeta.lockReason ||
    inspectionEditLock(job || selectedShip) ||
    'This checklist is locked by the server. Saved remarks are read-only.';

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (event) => {
      if (
        allowLeaveRef.current ||
        readOnly ||
        (text === (saved.remark || '') && measurementReading === (saved.measurementReading || ''))
      ) return;
      event.preventDefault();
      Alert.alert('Discard changes?', 'Your unsaved remarks will be lost.', [
        { text: 'Keep editing', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            allowLeaveRef.current = true;
            navigation.dispatch(event.data.action);
          },
        },
      ]);
    });
    return unsubscribe;
  }, [navigation, readOnly, saved.remark, saved.measurementReading, text, measurementReading]);

  async function save() {
    setSaving(true);
    const ok = await setRemark(itemId, text, measurementReading);
    setSaving(false);
    if (!ok) {
      return;
    }
    allowLeaveRef.current = true;
    navigation.goBack();
  }

  function setStatus(s) {
    setGrade(itemId, s);
  }

  function discard() {
    const goBack = () => navigation.goBack();
    const original = saved.remark || '';
    const originalReading = saved.measurementReading || '';
    if (text !== original || measurementReading !== originalReading) {
      Alert.alert('Discard changes?', 'Your unsaved remarks will be lost.', [
        { text: 'Keep editing', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            allowLeaveRef.current = true;
            goBack();
          },
        },
      ]);
      return;
    }
    goBack();
  }

  if (!item) {
    return (
      <View style={styles.root}>
        <AppBar title="Remarks" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Text style={styles.centerText}>That checklist item is not part of this inspection any more.</Text>
          <Button title="Go back" onPress={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <AppBar title="Remarks" onBack={discard} />
      <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Header title={item.name} subtitle={item.detail || item.sectionName} />

        <Text style={styles.label}>Grade</Text>
        <View style={styles.btnRow}>
          {GRADE_ORDER.map((g) => {
            const meta = GRADE_META[g];
            const active = current === g;
            return (
              <TouchableOpacity
                key={g}
                style={[
                  styles.gradeBtn,
                  { borderColor: active ? meta.solid : meta.border, backgroundColor: active ? meta.solid : meta.bg },
                ]}
                onPress={() => setStatus(g)}
                disabled={readOnly}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Mark ${meta.label}`}
              >
                <Text style={[styles.gradeText, { color: active ? '#fff' : meta.fg }]} numberOfLines={1}>
                  {meta.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={styles.label}>Remarks</Text>
        <TextInput
          style={styles.box}
          multiline
          numberOfLines={5}
          placeholder="Enter observation, defect, location…"
          placeholderTextColor="#9AA3B2"
          value={text}
          onChangeText={setText}
          editable={!readOnly}
          textAlignVertical="top"
          accessibilityLabel="Remarks"
        />

        <Text style={styles.label}>Measurement reading (if applicable)</Text>
        <TextInput
          style={[styles.box, styles.measurementBox]}
          placeholder="Enter the measurement reading"
          placeholderTextColor="#9AA3B2"
          value={measurementReading}
          onChangeText={setMeasurementReading}
          editable={!readOnly}
          accessibilityLabel="Measurement reading"
        />

        {readOnly ? (
          <Text style={styles.lockText}>{readOnlyReason}</Text>
        ) : null}

        {current && needsEvidence(current) && !text.trim() ? (
          <Text style={styles.hint}>
            A short remark helps the reviewer understand this {GRADE_META[current].label} finding. It is optional.
          </Text>
        ) : null}

        {saved.photo ? <Text style={styles.photoOk}>Photo evidence attached.</Text> : null}
        {saved.error ? (
          <View style={styles.errorBox}>
            <Feather name="alert-triangle" size={14} color="#E5484D" />
            <Text style={styles.errorText}>{saved.error}</Text>
          </View>
        ) : null}

        <Button title="Save Remarks" onPress={save} loading={saving} disabled={readOnly} />
        <Button
          title={readOnly ? 'View Photo Evidence' : 'Add Photo Evidence'}
          variant="secondary"
          onPress={() => navigation.navigate('PhotoEvidence', { itemId: item.id })}
        />
        <Button title="Cancel" variant="secondary" onPress={discard} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  container: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  centerText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: '#5B6B85', marginBottom: 8, textAlign: 'center', lineHeight: 20 },
  btnRow: { flexDirection: 'row', gap: 6, marginBottom: 4 },
  gradeBtn: { flex: 1, borderRadius: 10, paddingVertical: 11, alignItems: 'center', borderWidth: 1 },
  gradeText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11.5, letterSpacing: 0.2 },
  label: { fontFamily: FONT_FAMILY.bold, fontSize: 14, color: '#12233F', marginTop: 8, marginBottom: 6 },
  box: { fontFamily: FONT_FAMILY.regular, backgroundColor: '#F4F7FF', borderWidth: 1, borderColor: '#D6E2FF', borderRadius: 12, padding: 12, fontSize: 15, minHeight: 120, color: '#111' },
  measurementBox: { minHeight: 48 },
  hint: { fontFamily: FONT_FAMILY.regular, color: '#B26A00', fontSize: 12, marginTop: 6, lineHeight: 17 },
  lockText: { fontFamily: FONT_FAMILY.regular, color: '#8A5A00', fontSize: 12, marginTop: 8, lineHeight: 17 },
  photoOk: { fontFamily: FONT_FAMILY.bold, color: '#15803D', fontSize: 12, marginTop: 6 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFF5F5',
    borderWidth: 1,
    borderColor: '#FFD9D9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 10,
  },
  errorText: { fontFamily: FONT_FAMILY.bold, color: '#B42318', fontSize: 12.5, marginTop: 6, lineHeight: 17, flex: 1 },
});
