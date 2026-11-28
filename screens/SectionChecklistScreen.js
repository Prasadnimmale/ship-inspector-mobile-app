import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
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

function partCodeFromPart(part) {
  const value = String((part && (part.partCode || part.code || part.id)) || part || '')
    .trim()
    .toUpperCase();
  const match = /^PART[\s_-]*([A-Z]{1,3})\b/.exec(value);
  return match ? match[1] : /^[A-Z]{1,3}$/.test(value) ? value : null;
}

function partStatusMeta(status) {
  switch (status) {
    case 'Verified':
      return { bg: '#E3F7E9', fg: '#15803D', border: '#9BDDB0', icon: 'shield' };
    case 'Completed':
      return { bg: '#E3F7E9', fg: '#16A34A', border: '#A7F3D0', icon: 'check-circle' };
    case 'In Progress':
      return { bg: '#FFF4E0', fg: '#B26A00', border: '#F2D9A6', icon: 'clock' };
    default:
      return { bg: '#EEF2FA', fg: '#5B6B85', border: '#DCE3F0', icon: 'circle' };
  }
}

function computePartWorkflowStatus(part, checklist, jobRecord, checklistMeta) {
  const total = part && Array.isArray(part.items) ? part.items.length : 0;
  const done =
    part && Array.isArray(part.items)
      ? part.items.filter((i) => isAnswered(checklist[i.id] && checklist[i.id].status)).length
      : 0;

  const jobStatus = String((jobRecord && (jobRecord.status || jobRecord.inspectionStatus)) || '').toLowerCase();
  const jobStage = String((jobRecord && (jobRecord.stage || jobRecord.workflowStage)) || '').toLowerCase();

  if (
    jobStatus === 'closed' ||
    jobStatus === 'approved' ||
    jobStatus === 'completed' ||
    jobStage === 'completed' ||
    jobStage === 'final_closure' ||
    jobStage === 'closure'
  ) {
    return 'Verified';
  }
  if (
    jobStatus === 'submitted' ||
    jobStatus === 'under_review' ||
    jobStage === 'inspection_review' ||
    jobStage === 'review_rectification' ||
    (part && part.assignmentStatus === 'submitted') ||
    (total > 0 && done >= total)
  ) {
    return 'Completed';
  }
  if (done > 0 || (part && part.assignmentStatus === 'in_progress')) {
    return 'In Progress';
  }
  if (checklistMeta && checklistMeta.isLocked && done > 0) {
    return 'Completed';
  }
  return 'Not Started';
}

function partIsServerSaved(part, checklist) {
  if (!part || !part.items.length) return false;
  let hasAnsweredItem = false;
  return (
    part.items.every((item) => {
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
    }) && hasAnsweredItem
  );
}

/**
 * The inspection checklist (Part A, Part B, Part C, Part D, Part E, ...).
 *
 * Each assigned checklist template is displayed as a separate expandable/collapsible
 * Part card with its own heading, template name, completion count, workflow status
 * (Not Started, In Progress, Completed, Verified), and questions.
 */
export default function SectionChecklistScreen({ navigation, route }) {
  const {
    checklist,
    checklistMeta,
    job,
    parts: contextParts,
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

  // `partId` is the currently expanded part card; `null` means all parts are collapsed.
  const [partId, setPartId] = useState(null);
  const [initialPartSet, setInitialPartSet] = useState(false);
  const [savingPart, setSavingPart] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [error, setError] = useState('');
  const returnToPreview = route.params && route.params.returnToPreview === true;

  const readOnly = checklistIsReadOnly(job || selectedShip, checklistMeta);
  const readOnlyReason =
    checklistMeta.lockReason ||
    inspectionEditLock(job || selectedShip) ||
    'The server has locked this checklist - the answers below are read-only.';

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

  // Automatic synchronization every 4s while active:
  // 1) unlocks immediately when document verification finishes;
  // 2) reflects any newly added/removed checklist parts (e.g. Part C, D, E) from the Website.
  useAutoSync(
    useCallback(async () => {
      if (!token || !jobId) return;
      await Promise.all([
        refreshChecklist ? refreshChecklist(jobId).catch(() => null) : null,
        checklistMeta.verificationComplete !== true && syncJobDocuments
          ? syncJobDocuments(jobId, vesselId).catch(() => null)
          : null,
      ]);
    }, [token, jobId, vesselId, checklistMeta.verificationComplete, refreshChecklist, syncJobDocuments]),
    {
      intervalMs: 4000,
      enabled: Boolean(token && jobId),
      runOnFocus: false,
    }
  );

  // Build ordered parts (Part A, Part B, Part C, Part D, Part E, ...) from backend data.
  const parts = useMemo(() => {
    if (Array.isArray(contextParts) && contextParts.length > 0) {
      return contextParts.map((p) => {
        const codeStr = p.partCode || partCodeFromPart(p) || 'A';
        const codeLabel = p.code || `Part ${codeStr}`;
        const titleLabel = p.templateTitle || p.title || codeLabel;
        return {
          ...p,
          id: p.id || codeStr,
          partCode: codeStr,
          code: codeLabel,
          title: titleLabel,
          templateCode: p.templateCode || '',
          sections: Array.isArray(p.sections) ? p.sections : [],
          items: Array.isArray(p.items) ? p.items : [],
        };
      });
    }

    const map = new Map();
    (sections || []).forEach((s, idx) => {
      const pCode = s.part || partCodeFromPart(s.partLabel) || null;
      const key = pCode || s.assignmentId || s.templateId || s.partTitle || `part-${idx}`;
      if (!map.has(key)) {
        const code = pCode ? `Part ${pCode}` : s.partTitle || 'Checklist';
        const title =
          s.templateTitle ||
          (s.partTitle && s.partTitle !== code ? s.partTitle : s.name || code);
        map.set(key, {
          id: key,
          partCode: pCode || String(key),
          code,
          title,
          templateCode: s.templateCode || '',
          assignmentId: s.assignmentId || null,
          templateId: s.templateId || null,
          sections: [],
          items: [],
        });
      }
      const entry = map.get(key);
      entry.sections.push(s);
      entry.items.push(...(s.items || []));
    });
    if (!map.size && items.length) {
      map.set('A', {
        id: 'A',
        partCode: 'A',
        code: 'Part A',
        title: checklistMeta.templateName || 'Common Checklist',
        templateCode: '',
        sections: [{ id: 'sec-0', name: checklistMeta.templateName || 'Checklist', items }],
        items,
      });
    }
    return Array.from(map.values());
  }, [contextParts, sections, items, checklistMeta.templateName]);

  // Choose the initially expanded part card once.
  useEffect(() => {
    if (!parts.length) return;
    const requested = route.params && (route.params.part || route.params.initialPart || route.params.partCode);
    const requestedKey = requested == null ? null : String(requested);
    if (requestedKey && requestedKey !== requestedPartRef.current) {
      requestedPartRef.current = requestedKey;
      const code = partCodeFromPart(requested);
      const target =
        (code ? parts.find((part) => partCodeFromPart(part) === code) : null) ||
        parts.find((part) => String(part.id) === requestedKey);
      if (target) {
        setPartId(target.id);
        setInitialPartSet(true);
        return;
      }
    }
    if (initialPartSet) {
      // If currently selected part was removed, fall back to the first part
      if (partId && !parts.some((p) => p.id === partId)) {
        setPartId(parts[0].id);
      }
      return;
    }
    const target =
      parts.find((p) =>
        p.items.some((i) => i.mandatory !== false && !isAnswered(checklist[i.id] && checklist[i.id].status))
      ) || parts[0];
    setPartId(target.id);
    setInitialPartSet(true);
  }, [parts, checklist, initialPartSet, partId, route.params]);

  const activePart = useMemo(() => {
    if (!parts.length || !partId) return null;
    return parts.find((p) => p.id === partId) || null;
  }, [parts, partId]);

  const progress = useMemo(
    () =>
      parts.map((p) => {
        const total = p.items.length;
        const done = p.items.filter((i) => isAnswered(checklist[i.id] && checklist[i.id].status)).length;
        const status = computePartWorkflowStatus(p, checklist, job || selectedShip, checklistMeta);
        return {
          ...p,
          total,
          done,
          percent: total > 0 ? Math.round((done / total) * 100) : 0,
          status,
          serverSaved: partIsServerSaved(p, checklist),
        };
      }),
    [parts, checklist, job, selectedShip, checklistMeta]
  );

  const totalQ = progress.reduce((n, p) => n + p.total, 0);
  const totalDone = progress.reduce((n, p) => n + p.done, 0);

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

  async function savePart(partToSave) {
    if (savingPart) return;
    if (readOnly) {
      Alert.alert('Checklist locked', readOnlyReason);
      return;
    }
    const part = partToSave || activePart;
    const code = partCodeFromPart(part);
    if (!part || !code) {
      Alert.alert('Checklist part unavailable', 'Select a checklist part before saving.');
      return;
    }
    setSavingPart(true);
    setSaveError('');
    try {
      await savePartResponses(code);
      if (returnToPreview) {
        navigation.navigate('ReviewSubmit', { jobId, vesselId });
        return;
      }
      const currentIdx = parts.findIndex((p) => p.id === part.id);
      const nextPart =
        parts.slice(currentIdx + 1).find((p) =>
          p.items.some((i) => i.mandatory !== false && !isAnswered(checklist[i.id] && checklist[i.id].status))
        ) || parts[currentIdx + 1] || null;

      if (nextPart) {
        setPartId(nextPart.id);
      } else {
        navigation.navigate('ReviewSubmit', { jobId, vesselId });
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
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <ConnectionBanner />

        {/* Vessel & Overall Progress Header */}
        <View style={styles.titleBlock}>
          <Text style={styles.title}>Inspection Checklists</Text>
          <Text style={styles.subtitle} numberOfLines={2}>
            {selectedShip ? `${selectedShip.name}${selectedShip.imo ? ` • ${selectedShip.imo}` : ''}` : 'No vessel selected'}
          </Text>
          <Text style={styles.verificationStatus}>
            Assigned Parts: {progress.map((p) => p.code).join(', ')} ({progress.length}{' '}
            {progress.length === 1 ? 'Part' : 'Parts'})
          </Text>
          <Text style={styles.verificationStatus}>
            Document Verification:{' '}
            {checklistMeta.verificationComplete === true ||
            job?.documentVerificationPassed === true ||
            selectedShip?.documentVerificationPassed === true
              ? 'Complete'
              : checklistMeta.verificationComplete === false ||
                job?.documentVerificationPassed === false ||
                selectedShip?.documentVerificationPassed === false
              ? 'Pending'
              : 'Confirmed'}
          </Text>
        </View>

        {/* Overall Checklist Summary Bar */}
        <View style={styles.overallCard}>
          <View style={styles.progressTop}>
            <Text style={styles.progressTitle}>
              Overall Completion ({progress.length} {progress.length === 1 ? 'Part' : 'Parts'})
            </Text>
            <Text style={styles.progressPct}>
              {totalQ ? Math.round((totalDone / totalQ) * 100) : 0}%
            </Text>
          </View>
          <ProgressBar value={totalDone} total={totalQ} height={8} />
          <Text style={styles.progressFoot}>
            {totalDone} of {totalQ} total questions answered across all assigned parts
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
            <Text style={styles.lockText}>{readOnlyReason}</Text>
          </View>
        ) : null}

        {/* Quick Part Selector Chips (Part A, Part B, Part C, Part D, ...) */}
        {progress.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.partsChipScroll}
          >
            {progress.map((p) => {
              const active = activePart && p.id === activePart.id;
              const sMeta = partStatusMeta(p.status);
              return (
                <TouchableOpacity
                  key={`chip-${p.id}`}
                  style={[styles.partChip, active && styles.partChipActive]}
                  onPress={() => setPartId(active ? null : p.id)}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityState={{ selected: Boolean(active) }}
                  accessibilityLabel={`${p.code} – ${p.title}, ${p.done} of ${p.total} answered, ${p.status}`}
                >
                  <View style={styles.partChipTop}>
                    <Text style={[styles.partCode, active && styles.partCodeActive]}>{p.code}</Text>
                    <View
                      style={[
                        styles.partMiniStatus,
                        { backgroundColor: active ? 'rgba(255,255,255,0.2)' : sMeta.bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.partMiniStatusText,
                          { color: active ? '#FFFFFF' : sMeta.fg },
                        ]}
                      >
                        {p.status}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.partTitle, active && styles.partTitleActive]} numberOfLines={1}>
                    {p.title}
                  </Text>
                  <Text style={[styles.partCount, active && styles.partCountActive]}>
                    {p.done}/{p.total} Completed ({p.percent}%)
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : null}

        <Text style={styles.hint}>
          {readOnly
            ? 'Tap any Checklist Part below to expand and view its questions, remarks, and photo evidence.'
            : 'Tap a Checklist Part (Part A, Part B, Part C, …) to expand its questions. Choose GREEN, AMBER, RED or NA, or tap a question to add remarks and photo evidence.'}
        </Text>

        {/* Separate Expandable/Collapsible Cards for Part A, Part B, Part C, Part D, ... */}
        {progress.map((p, pIdx) => {
          const isExpanded = Boolean(activePart && activePart.id === p.id);
          const sMeta = partStatusMeta(p.status);
          const nextPart = progress[pIdx + 1] || null;
          const partSections =
            Array.isArray(p.sections) && p.sections.length > 0
              ? p.sections
              : [{ id: `${p.id}-all`, name: p.title, items: p.items }];

          return (
            <View
              key={`part-card-${p.id}`}
              style={[styles.partAccordionCard, isExpanded && styles.partAccordionCardExpanded]}
            >
              {/* Expandable Part Header */}
              <TouchableOpacity
                style={styles.partAccordionHeader}
                onPress={() => setPartId(isExpanded ? null : p.id)}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityState={{ expanded: isExpanded }}
                accessibilityLabel={`${p.code} – ${p.title}, ${p.status}, ${p.done} of ${p.total} completed`}
              >
                <View style={styles.partHeaderTopRow}>
                  <View
                    style={[
                      styles.partBadge,
                      p.partCode === 'A' ? styles.partBadgeA : styles.partBadgeOther,
                    ]}
                  >
                    <Text
                      style={[
                        styles.partBadgeText,
                        p.partCode === 'A' ? styles.partBadgeTextA : styles.partBadgeTextOther,
                      ]}
                    >
                      {p.code}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.statusPill,
                      { backgroundColor: sMeta.bg, borderColor: sMeta.border },
                    ]}
                  >
                    <Feather name={sMeta.icon} size={11} color={sMeta.fg} />
                    <Text style={[styles.statusPillText, { color: sMeta.fg }]}>{p.status}</Text>
                  </View>
                </View>

                <View style={styles.partHeaderMainRow}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.partHeaderHeading}>
                      {p.code} – {p.title}
                    </Text>
                    <Text style={styles.partHeaderSub}>
                      {p.templateCode ? `${p.templateCode} • ` : ''}
                      {p.done} of {p.total} Questions Completed ({p.percent}%)
                    </Text>
                  </View>
                  <View style={styles.chevronCircle}>
                    <Feather
                      name={isExpanded ? 'chevron-up' : 'chevron-down'}
                      size={18}
                      color={BLUE}
                    />
                  </View>
                </View>

                <View style={{ marginTop: 10 }}>
                  <ProgressBar value={p.done} total={p.total} height={7} />
                </View>
              </TouchableOpacity>

              {/* Expanded Part Questions (Only this part's questions are shown) */}
              {isExpanded ? (
                <View style={styles.partAccordionBody}>
                  {partSections.map((sec, sIdx) => (
                    <View key={`${p.id}-sec-${sec.id || sIdx}`} style={styles.sectionGroup}>
                      {sec.name && sec.name !== p.title ? (
                        <View style={styles.sectionHeaderBar}>
                          <Feather name="list" size={13} color={BLUE} />
                          <Text style={styles.sectionHeaderText}>{sec.name}</Text>
                        </View>
                      ) : null}

                      {(sec.items || []).map((item) => (
                        <ChecklistItem
                          key={item.id}
                          item={item}
                          value={checklist[item.id]}
                          syncState={syncStateOf(item)}
                          disabled={readOnly}
                          onGrade={(g) => setGrade(item.id, g)}
                          onPress={() => navigation.navigate('Remarks', { itemId: item.id })}
                        />
                      ))}
                    </View>
                  ))}

                  {!readOnly ? (
                    <View style={styles.partSaveWrap}>
                      {saveError ? <Text style={styles.saveError}>{saveError}</Text> : null}
                      <Button
                        title={
                          returnToPreview
                            ? `Save ${p.code} Changes & Return to Preview`
                            : nextPart
                            ? `Save ${p.code} & Continue to ${nextPart.code}`
                            : `Save ${p.code} & Preview`
                        }
                        onPress={() => savePart(p)}
                        loading={savingPart}
                        disabled={readOnly || savingPart}
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}

        {/* Overall Footer Action */}
        <View style={styles.footer}>
          <Button
            title={readOnly ? 'View Checklist Preview' : 'Preview All Parts & Submit'}
            variant={readOnly ? 'primary' : 'secondary'}
            onPress={() =>
              readOnly
                ? navigation.navigate('ReviewSubmit', { jobId, vesselId })
                : review()
            }
            disabled={savingPart}
          />
          {readOnly ? (
            <Text style={styles.lockFoot}>
              This checklist is read-only. Saved answers cannot be changed or submitted.
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F9FF' },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10, backgroundColor: '#fff' },
  centerText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: GRAY, textAlign: 'center', lineHeight: 20 },

  titleBlock: { marginBottom: 12 },
  title: { fontFamily: FONT_FAMILY.extraBold, fontSize: 20, color: NAVY },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginTop: 2 },
  verificationStatus: { fontFamily: FONT_FAMILY.semiBold, fontSize: 12, color: GRAY, marginTop: 4 },

  overallCard: {
    backgroundColor: '#EAF2FF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D8E6FF',
    padding: 12,
    marginBottom: 12,
  },
  progressTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  progressTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13.5, color: NAVY, flexShrink: 1, marginRight: 8 },
  progressPct: { fontFamily: FONT_FAMILY.extraBold, fontSize: 18, color: BLUE },
  progressFoot: { fontFamily: FONT_FAMILY.semiBold, fontSize: 11.5, color: '#4A5B78', marginTop: 8 },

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

  partsChipScroll: { gap: 10, paddingBottom: 4 },
  partChip: {
    width: 175,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  partChipActive: { backgroundColor: BLUE, borderColor: BLUE },
  partChipTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  partCode: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11.5, color: BLUE, letterSpacing: 0.3 },
  partCodeActive: { color: '#FFFFFF' },
  partMiniStatus: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  partMiniStatusText: { fontFamily: FONT_FAMILY.bold, fontSize: 9.5 },
  partTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13, color: NAVY, marginTop: 5 },
  partTitleActive: { color: '#FFFFFF' },
  partCount: { fontFamily: FONT_FAMILY.bold, fontSize: 11, color: GRAY, marginTop: 4 },
  partCountActive: { color: 'rgba(255,255,255,0.9)' },

  hint: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, marginTop: 10, marginBottom: 10, lineHeight: 17 },

  partAccordionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER,
    marginBottom: 14,
    overflow: 'hidden',
  },
  partAccordionCardExpanded: {
    borderColor: '#9CC3FA',
    borderWidth: 1.5,
  },
  partAccordionHeader: {
    padding: 14,
    backgroundColor: '#FFFFFF',
  },
  partHeaderTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  partBadge: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  partBadgeA: {
    backgroundColor: '#E3F7E9',
  },
  partBadgeOther: {
    backgroundColor: '#EAF2FF',
  },
  partBadgeText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 11.5,
  },
  partBadgeTextA: {
    color: '#15803D',
  },
  partBadgeTextOther: {
    color: BLUE,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  statusPillText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 11,
  },
  partHeaderMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  partHeaderHeading: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 15.5,
    color: NAVY,
    lineHeight: 21,
  },
  partHeaderSub: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 12,
    color: GRAY,
    marginTop: 3,
  },
  chevronCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#EEF4FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  partAccordionBody: {
    paddingHorizontal: 12,
    paddingBottom: 14,
    paddingTop: 6,
    backgroundColor: '#F9FBFF',
    borderTopWidth: 1,
    borderTopColor: '#E8EFFC',
  },
  sectionGroup: {
    marginTop: 6,
  },
  sectionHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  sectionHeaderText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 13,
    color: BLUE,
    flex: 1,
  },
  partSaveWrap: {
    marginTop: 10,
  },

  footer: { marginTop: 8 },
});
