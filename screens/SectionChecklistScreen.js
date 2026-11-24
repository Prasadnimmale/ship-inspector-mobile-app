import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import ChecklistItem from '../components/ChecklistItem';
import Button from '../components/Button';
import ProgressBar from '../components/ProgressBar';
import ConnectionBanner from '../components/ConnectionBanner';
import { useInspection } from '../services/InspectionContext';
import { useAutoSync } from '../services/useAutoSync';
import { isAnswered } from '../services/grades';
import { checklistIsReadOnly, inspectionEditLock } from '../services/inspectionRules';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';

function partLetter(part) {
  const value = String((part && (part.code || part.id)) || part || '').trim().toUpperCase();
  const match = /^PART[\s_-]*([A-Z])\b/.exec(value);
  return match ? match[1] : /^[A-Z]$/.test(value) ? value : null;
}

function partIsServerSaved(part, checklist) {
  if (!part || !part.items.length) return false;
  let hasAnsweredItem = false;
  return part.items.every((item) => {
    const answer = checklist[item.id] || {};
    const answered = isAnswered(answer.status);
    const hasData = Boolean(
      (answer.remark || '').trim() ||
        (answer.measurementReading || '').trim() ||
        answer.photo ||
        (Array.isArray(answer.photoEvidence) && answer.photoEvidence.length)
    );
    if (!answered && (item.mandatory !== false || hasData)) return false;
    if (!answered) return answer.synced === true && !answer.saving && !answer.error;
    hasAnsweredItem = true;
    return answer.synced === true && !answer.saving && !answer.error;
  }) && hasAnsweredItem;
}

/**
 * The inspection checklist.
 *
 * The questions come from the backend: the checklist the server assigned to
 * this job (GET /api/v1/mobile/inspector/jobs/{jobId}/checklist), grouped by
 * the sections the server sent. The app holds no checklist of its own.
 *
 * Every answer is written back to the backend straight away
 * (POST /api/v1/mobile/inspector/save-response). An answer that could not be
 * sent is kept on the device and pushed again when the connection is back - the
 * screen always says which of the two happened.
 *
 * The checklist is re-read from the server every time the screen comes back
 * into focus (for example after a remark was saved or the inspection was
 * submitted), so what is on screen is what the backend holds.
 */
export default function SectionChecklistScreen({ navigation, route }) {
  const {
    checklist,
    checklistMeta,
    job,
    sections,
    items,
    selectedShip,
    token,
    loadChecklist,
    refreshChecklist,
    syncJobDocuments,
    setGrade,
    flushPending,
    savePartResponses,
    pendingCount,
    syncStatus,
    syncProgress,
    lastSyncAt,
    triggerSync,
  } = useInspection();

  const jobId = (route.params && route.params.jobId) || (selectedShip && selectedShip.jobId) || null;
  const vesselId = (route.params && route.params.vesselId) || (selectedShip && selectedShip.id) || null;

  const [partId, setPartId] = useState(null);
  const [initialPartSet, setInitialPartSet] = useState(false);
  const [savingPart, setSavingPart] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [error, setError] = useState('');
  const returnToPreview = route.params && route.params.returnToPreview === true;

  // Closed jobs stay viewable, but neither server flags nor lifecycle status
  // permit edits in this checklist.
  const readOnly = checklistIsReadOnly(job || selectedShip, checklistMeta);
  const readOnlyReason =
    checklistMeta.lockReason ||
    inspectionEditLock(job || selectedShip) ||
    'The server has locked this checklist - the answers below are read-only.';

  // Remember which job has already been loaded so that returning to this
  // screen (for example after editing a remark or a photo) only refreshes the
  // answers the server holds instead of wiping the list and blocking taps while
  // a full reload runs.
  const loadedJobIdRef = useRef(null);
  const partJobIdRef = useRef(jobId);
  const requestedPartRef = useRef(null);

  useEffect(() => {
    if (partJobIdRef.current === jobId) return;
    partJobIdRef.current = jobId;
    loadedJobIdRef.current = null;
    requestedPartRef.current = null;
    setPartId(null);
    setInitialPartSet(false);
  }, [jobId]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        if (!token || !jobId) {
          if (!cancelled) setError('Open an inspection from the Home tab first.');
          return;
        }
        if (loadedJobIdRef.current !== jobId) {
          const loaded = await loadChecklist(jobId, vesselId);
          if (cancelled) return;
          if (loaded) {
            loadedJobIdRef.current = jobId;
            setError('');
          } else {
            setError('The checklist for this inspection could not be loaded from the server.');
          }
        } else {
          // Keep the list on screen and just re-read the saved answers.
          await Promise.all([
            refreshChecklist(jobId),
            syncJobDocuments ? syncJobDocuments(jobId, vesselId).catch(() => null) : null,
          ]);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [token, jobId, vesselId, loadChecklist, refreshChecklist, syncJobDocuments])
  );

  // If document verification is still pending while the checklist screen is open,
  // poll lightweight document status every 4s so the checklist unlocks as soon as
  // the reviewer verifies the remaining certificates.
  useAutoSync(
    useCallback(async () => {
      if (!token || !jobId || !syncJobDocuments) return;
      await syncJobDocuments(jobId, vesselId);
    }, [token, jobId, vesselId, syncJobDocuments]),
    {
      intervalMs: 4000,
      enabled: Boolean(token && jobId && checklistMeta.verificationComplete !== true),
      runOnFocus: false,
    }
  );

  // The parts are the backend's own sections, grouped by the Part A / Part B
  // split when the server sends one.
  const parts = useMemo(() => {
    const map = new Map();
    (sections || []).forEach((s) => {
      const key = s.part || s.partTitle || 'all';
      if (!map.has(key)) {
        const code = s.part ? `Part ${s.part}` : s.partTitle || 'Checklist';
        const title =
          s.partTitle && s.partTitle !== code
            ? s.partTitle
            : s.name || code;
        map.set(key, {
          id: key,
          code,
          title,
          items: [],
        });
      }
      map.get(key).items.push(...(s.items || []));
    });
    if (!map.size && items.length) {
      map.set('all', { id: 'all', code: 'Checklist', title: 'All items', items });
    }
    return Array.from(map.values());
  }, [sections, items]);
  const partA = parts.find((part) => partLetter(part) === 'A');
  const hasPartB = parts.some((part) => partLetter(part) === 'B');
  const partAConfirmed = !partA || partIsServerSaved(partA, checklist);

  // Choose the starting part once: an explicitly requested part (used when
  // navigating from the Part-A save action to Part B), otherwise the first part that
  // still has unanswered required questions, falling back to Part A. This
  // restores the right section when the job is reopened.
  useEffect(() => {
    if (!parts.length) return;
    const requested = route.params && (route.params.part || route.params.initialPart || route.params.partCode);
    const requestedKey = requested == null ? null : String(requested);
    if (requestedKey && requestedKey !== requestedPartRef.current) {
      requestedPartRef.current = requestedKey;
      const code = partLetter(requested);
      const target = code ? parts.find((part) => partLetter(part) === code) : null;
      if (target) {
        const requestedTarget = code === 'B' && !partAConfirmed ? partA : target;
        if (requestedTarget !== target) {
          Alert.alert('Save Part-A first', 'Complete and save Part-A before opening Part-B.');
        }
        setPartId(requestedTarget.id);
        setInitialPartSet(true);
        return;
      }
    }
    if (initialPartSet) return;
    const target =
      parts.find((p) =>
        p.items.some((i) => i.mandatory !== false && !isAnswered(checklist[i.id] && checklist[i.id].status))
      ) || parts[0];
    setPartId(target.id);
    setInitialPartSet(true);
  }, [parts, checklist, initialPartSet, route.params, partA, partAConfirmed]);

  const activePart = useMemo(() => {
    if (!parts.length) return null;
    return parts.find((p) => p.id === partId) || parts[0];
  }, [parts, partId]);

  const progress = useMemo(
    () =>
      parts.map((p) => ({
        id: p.id,
        code: p.code,
        title: p.title,
        total: p.items.length,
        done: p.items.filter((i) => isAnswered(checklist[i.id] && checklist[i.id].status)).length,
      })),
    [parts, checklist]
  );

  const totalQ = progress.reduce((n, p) => n + p.total, 0);
  const totalDone = progress.reduce((n, p) => n + p.done, 0);
  const current = progress.find((p) => p.id === (activePart && activePart.id)) || { done: 0, total: 0 };

  useLayoutEffect(() => {
    navigation.setOptions({ title: activePart ? `Checklist · ${activePart.code}` : 'Checklist' });
  }, [navigation, activePart]);

  function syncStateOf(item) {
    const v = checklist[item.id];
    if (!v) return null;
    if (v.error) return 'error';
    if (v.saving) return 'saving';
    return null;
  }

  async function retryPending() {
    const sent = await flushPending();
    Alert.alert(
      sent ? 'Sent to the server' : 'Still not sent',
      sent
        ? `${sent} answer${sent === 1 ? '' : 's'} reached the server.`
        : 'The server could not be reached. The answers are kept on this device and will be sent later.'
    );
  }

  async function saveActivePart() {
    if (savingPart) return;
    if (readOnly) {
      Alert.alert('Checklist locked', checklistMeta.lockReason || 'The server has locked this checklist.');
      return;
    }
    const part = activePart;
    const code = partLetter(part);
    if (!part || (code !== 'A' && code !== 'B')) {
      Alert.alert('Checklist part unavailable', 'Open Part A or Part B before saving this checklist.');
      return;
    }
    setSavingPart(true);
    setSaveError('');
    try {
      await savePartResponses(code);
      if (returnToPreview || (code === 'B') || (code === 'A' && !hasPartB)) {
        navigation.navigate('ReviewSubmit', { jobId, vesselId });
      } else {
        navigation.navigate('SectionChecklist', { jobId, vesselId, part: 'B' });
      }
    } catch (e) {
      const message = e && e.message ? e.message : `Part ${code} could not be saved. Try again.`;
      setSaveError(message);
      Alert.alert(`Part ${code} save failed`, message);
    } finally {
      setSavingPart(false);
    }
  }

  function review() {
    const unanswered = totalQ - totalDone;
    if (unanswered > 0) {
      Alert.alert(
        'Checklist incomplete',
        `${unanswered} of ${totalQ} questions have no answer yet. You can review now and fill them in later, or keep going.`,
        [
          { text: 'Keep answering', style: 'cancel' },
          { text: 'Review anyway', onPress: () => navigation.navigate('ReviewSubmit', { jobId, vesselId }) },
        ]
      );
      return;
    }
    navigation.navigate('ReviewSubmit', { jobId, vesselId });
  }

  const listHeader = (
    <View>
      <ConnectionBanner />

      <View style={styles.titleBlock}>
        <Text style={styles.title}>Inspection Checklist</Text>
        <Text style={styles.subtitle} numberOfLines={2}>
          {selectedShip ? `${selectedShip.name}${selectedShip.imo ? ` • ${selectedShip.imo}` : ''}` : 'No vessel selected'}
        </Text>
        {checklistMeta.templateName ? <Text style={styles.template} numberOfLines={1}>{checklistMeta.templateName}</Text> : null}
        <Text style={styles.verificationStatus}>
          Verification status:{' '}
          {checklistMeta.verificationComplete === true ||
          job?.documentVerificationPassed === true ||
          selectedShip?.documentVerificationPassed === true
            ? 'Complete'
            : checklistMeta.verificationComplete === false ||
              job?.documentVerificationPassed === false ||
              selectedShip?.documentVerificationPassed === false
            ? 'Pending'
            : 'Not confirmed by the server'}
        </Text>
      </View>

      {pendingCount > 0 ? (
        readOnly ? (
          <View style={styles.pendingBox}>
            <Feather name="cloud-off" size={15} color="#8A5A00" />
            <Text style={styles.pendingText}>
              {pendingCount} answer{pendingCount === 1 ? '' : 's'} remain unsaved and cannot be sent while this checklist is read-only.
            </Text>
          </View>
        ) : (
          <TouchableOpacity style={styles.pendingBox} onPress={retryPending} accessibilityRole="button">
            <Feather name="cloud-off" size={15} color="#8A5A00" />
            <Text style={styles.pendingText}>
              {pendingCount} answer{pendingCount === 1 ? '' : 's'} not on the server yet — tap to retry.
            </Text>
          </TouchableOpacity>
        )
      ) : null}

      {syncStatus === 'syncing' ? (
        <View style={styles.pendingBox}>
          <Feather name="refresh-cw" size={15} color="#8A5A00" />
          <Text style={styles.pendingText}>
            Syncing: {syncProgress.done} of {syncProgress.total || pendingCount || 0}
          </Text>
        </View>
      ) : null}
      {pendingCount === 0 && syncStatus === 'synced' ? (
        <View style={styles.pendingBox}>
          <Feather name="check-circle" size={15} color="#16A34A" />
          <Text style={styles.pendingText}>
            All changes synced{lastSyncAt ? ` · ${new Date(lastSyncAt).toLocaleTimeString()}` : ''}
          </Text>
        </View>
      ) : null}
      {syncStatus === 'failed' ? (
        <TouchableOpacity style={styles.pendingBox} onPress={() => triggerSync && triggerSync()}>
          <Feather name="alert-triangle" size={15} color="#E5484D" />
          <Text style={styles.pendingText}>Sync interrupted — tap to retry.</Text>
        </TouchableOpacity>
      ) : null}

      {readOnly ? (
        <View style={styles.lockBox}>
          <Feather name="lock" size={15} color="#8A5A00" />
          <Text style={styles.lockText}>
            {readOnlyReason}
          </Text>
        </View>
      ) : null}

      {parts.length > 1 ? (
        <View style={styles.partsRow}>
          {progress.map((p) => {
            const active = p.id === (activePart && activePart.id);
            const complete = p.total > 0 && p.done >= p.total;
            const lockedUntilPartASaved =
              !readOnly && partLetter(p) === 'B' && !partAConfirmed;
            return (
              <TouchableOpacity
                key={p.id}
                style={[styles.partTab, active && styles.partTabActive, lockedUntilPartASaved && styles.partTabLocked]}
                onPress={() => {
                  if (lockedUntilPartASaved) {
                    Alert.alert('Save Part-A first', 'Complete and save Part-A before opening Part-B.');
                    return;
                  }
                  setPartId(p.id);
                }}
                disabled={lockedUntilPartASaved}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${p.code} ${p.title}, ${p.done} of ${p.total} answered`}
              >
                <Text style={[styles.partCode, active && styles.partCodeActive]}>{p.code}</Text>
                <Text style={[styles.partTitle, active && styles.partTitleActive]} numberOfLines={1}>{p.title}</Text>
                <Text style={[styles.partCount, active && styles.partCountActive]}>{p.done}/{p.total}</Text>
                {complete ? <Feather name="check-circle" size={12} color={active ? '#FFFFFF' : '#16A34A'} /> : null}
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      <View style={styles.progressCard}>
        <View style={styles.progressTop}>
          <Text style={styles.progressTitle}>{activePart ? `${activePart.code} — ${activePart.title}` : 'Checklist'}</Text>
          <Text style={styles.progressPct}>{current.total ? Math.round((current.done / current.total) * 100) : 0}%</Text>
        </View>
        <ProgressBar value={current.done} total={current.total} height={8} />
        <Text style={styles.progressFoot}>{current.done} of {current.total} answered</Text>
        <Text style={styles.progressOverall}>Whole inspection: {totalDone} of {totalQ} answered</Text>
      </View>

      <Text style={styles.hint}>
        {readOnly
          ? 'Saved answers are read-only. Tap a question to view its remarks and photo evidence.'
          : 'Choose GREEN, AMBER, RED or NA for each question. Tap a question to add remarks or a photo.'}
      </Text>
    </View>
  );

  const listFooter = (
    <View style={styles.footer}>
      {saveError ? <Text style={styles.saveError}>{saveError}</Text> : null}
      {readOnly ? (
        <Button
          title="View Checklist Preview"
          onPress={() => navigation.navigate('ReviewSubmit', { jobId, vesselId })}
          disabled={savingPart}
        />
      ) : activePart && partLetter(activePart) === 'A' ? (
        <Button
          title={
            returnToPreview
              ? 'Save Part-A Changes & Return to Preview'
              : hasPartB
              ? 'Save & Continue to Part-B'
              : 'Save Part-A & Preview'
          }
          onPress={saveActivePart}
          loading={savingPart}
          disabled={readOnly || savingPart}
        />
      ) : activePart && partLetter(activePart) === 'B' ? (
        <Button
          title={returnToPreview ? 'Save Part-B Changes & Return to Preview' : 'Save & Preview'}
          onPress={saveActivePart}
          loading={savingPart}
          disabled={readOnly || savingPart}
        />
      ) : (
        <Button title="Preview Checklist" onPress={review} disabled={readOnly || savingPart} />
      )}
      {readOnly ? <Text style={styles.lockFoot}>This checklist is read-only. Saved answers cannot be changed or submitted.</Text> : null}
    </View>
  );

  const headerTitle = activePart ? `Checklist · ${activePart.code}` : 'Checklist';

  if (checklistMeta.loading && !items.length) {
    return (
      <View style={styles.container}>
        <AppBar title={headerTitle} onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading the checklist from the server…</Text>
        </View>
      </View>
    );
  }

  if (error && !items.length) {
    return (
      <View style={styles.container}>
        <AppBar title={headerTitle} onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Feather name="alert-triangle" size={22} color="#E5484D" />
          <Text style={styles.centerText}>{error}</Text>
          <Button title="Try again" onPress={() => loadChecklist(jobId, vesselId)} />
          <Button title="Go back" variant="secondary" onPress={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  // The request succeeded but the backend assigned no questions to this job,
  // or it locked the checklist before any could be executed.
  if (!items.length) {
    const locked = readOnly;
    return (
      <View style={styles.container}>
        <AppBar title={headerTitle} onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Feather name={locked ? 'lock' : 'clipboard'} size={22} color={locked ? '#B26A00' : GRAY} />
          <Text style={styles.centerText}>
            {locked
              ? readOnlyReason
              : 'The backend has not assigned a checklist to this inspection yet.'}
            {!locked && checklistMeta.error ? `\n${checklistMeta.error}` : ''}
          </Text>
          <Button title="Reload checklist" onPress={() => loadChecklist(jobId, vesselId)} />
          <Button title="Go back" variant="secondary" onPress={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <AppBar title={headerTitle} onBack={() => navigation.goBack()} />
      <FlatList
        data={activePart ? activePart.items : []}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.content}
        ListHeaderComponent={listHeader}
        renderItem={({ item }) => (
          <ChecklistItem
            item={item}
            value={checklist[item.id]}
            syncState={syncStateOf(item)}
            disabled={readOnly}
            onGrade={(g) => setGrade(item.id, g)}
            onPress={() => navigation.navigate('Remarks', { itemId: item.id })}
          />
        )}
        ListFooterComponent={listFooter}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F9FF' },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10, backgroundColor: '#fff' },
  centerText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: GRAY, textAlign: 'center', lineHeight: 20 },

  titleBlock: { marginBottom: 12 },
  title: { fontFamily: FONT_FAMILY.extraBold, fontSize: 20, color: NAVY },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginTop: 2 },
  template: { fontFamily: FONT_FAMILY.bold, fontSize: 12, color: BLUE, marginTop: 4 },
  verificationStatus: { fontFamily: FONT_FAMILY.semiBold, fontSize: 12, color: GRAY, marginTop: 5 },

  pendingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF7E6',
    borderWidth: 1,
    borderColor: '#F2D9A6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  pendingText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12, color: '#8A5A00', lineHeight: 17 },

  lockBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF7E6',
    borderWidth: 1,
    borderColor: '#F2D9A6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
  },
  lockText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12, color: '#8A5A00', lineHeight: 17 },
  lockFoot: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: GRAY, marginTop: 8, textAlign: 'center', lineHeight: 16 },
  saveError: {
    fontFamily: FONT_FAMILY.medium,
    color: '#B42318',
    backgroundColor: '#FFF5F5',
    borderWidth: 1,
    borderColor: '#FFD9D9',
    borderRadius: 10,
    padding: 10,
    marginBottom: 8,
    fontSize: 12.5,
    lineHeight: 18,
  },

  partsRow: { flexDirection: 'row', gap: 10 },
  partTab: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  partTabActive: { backgroundColor: BLUE, borderColor: BLUE },
  partTabLocked: { opacity: 0.55 },
  partCode: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11, color: BLUE, letterSpacing: 0.4 },
  partCodeActive: { color: 'rgba(255,255,255,0.85)' },
  partTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13.5, color: NAVY, marginTop: 2 },
  partTitleActive: { color: '#FFFFFF' },
  partCount: { fontFamily: FONT_FAMILY.bold, fontSize: 11.5, color: GRAY, marginTop: 4 },
  partCountActive: { color: 'rgba(255,255,255,0.9)' },

  progressCard: {
    backgroundColor: '#EAF2FF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D8E6FF',
    padding: 12,
    marginTop: 12,
  },
  progressTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  progressTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13.5, color: NAVY, flexShrink: 1, marginRight: 8 },
  progressPct: { fontFamily: FONT_FAMILY.extraBold, fontSize: 18, color: BLUE },
  progressFoot: { fontFamily: FONT_FAMILY.semiBold, fontSize: 11.5, color: '#4A5B78', marginTop: 8 },
  progressOverall: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: '#4A5B78', marginTop: 2 },

  hint: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, marginTop: 12, marginBottom: 4, lineHeight: 17 },

  footer: { marginTop: 12 },
});
