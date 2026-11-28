import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Alert, Image, ActivityIndicator } from 'react-native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import Button from '../components/Button';
import ConnectionBanner from '../components/ConnectionBanner';
import { useInspection } from '../services/InspectionContext';
import { useAutoSync } from '../services/useAutoSync';
import { FONT_FAMILY } from '../theme/typography';
import {
  fetchDocumentsApi,
  fetchDocumentRequirementsApi,
  documentListSignature,
} from '../services/api';
import { GRADE, GRADE_META, normalizeGrade, needsEvidence } from '../services/grades';
import { isInspectorAccount } from '../services/checklistModel';
import { photoSource } from '../services/mobileApi';
import {
  checklistIsReadOnly,
  inspectionEditLock,
  evaluateDocumentVerification,
} from '../services/inspectionRules';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';

function CountChip({ grade, count }) {
  const meta = GRADE_META[grade];
  return (
    <View style={[styles.countChip, { backgroundColor: meta.bg, borderColor: meta.border }]}>
      <Feather name={meta.icon} size={12} color={meta.fg} />
      <Text style={[styles.countNum, { color: meta.fg }]}>{count}</Text>
      <Text style={[styles.countLabel, { color: meta.fg }]}>{meta.label}</Text>
    </View>
  );
}

/**
 * Final review and submission.
 *
 * Everything shown here comes from the checklist the backend assigned and from
 * the answers the backend already holds. Submitting calls the backend's mobile
 * submission endpoint, which stores the inspection and generates the Punch List
 * for the reviewer.
 */
export default function ReviewSubmitScreen({ navigation, route }) {
  const {
    selectedShip,
    checklist,
    checklistMeta,
    items,
    sections,
    inspector,
    job,
    loadJobDetails,
    jobDocsByJobId,
    jobReqsByJobId,
    syncJobDocuments,
    submitInspection,
    pendingCount,
    refreshChecklist,
    token,
  } = useInspection();

  const jobId =
    (route.params && route.params.jobId) ||
    (selectedShip && selectedShip.jobId) ||
    checklistMeta.jobId ||
    null;
  const vesselId =
    (route.params && route.params.vesselId) ||
    (selectedShip && selectedShip.id) ||
    (job && job.vesselId) ||
    null;

  const cachedDocs =
    jobId != null && jobDocsByJobId && Array.isArray(jobDocsByJobId[String(jobId)])
      ? jobDocsByJobId[String(jobId)]
      : null;
  const cachedReqs =
    jobId != null && jobReqsByJobId && Array.isArray(jobReqsByJobId[String(jobId)])
      ? jobReqsByJobId[String(jobId)]
      : null;

  const [loading, setLoading] = useState(false);
  const [refreshingPreview, setRefreshingPreview] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [jobDocs, setJobDocs] = useState(() => cachedDocs || []);
  const [jobRequirements, setJobRequirements] = useState(() => cachedReqs || []);
  const [docsLoaded, setDocsLoaded] = useState(() => Boolean(cachedDocs));
  const submittingRef = useRef(false);
  const docsRef = useRef(jobDocs);
  docsRef.current = jobDocs;

  useEffect(() => {
    if (cachedDocs) {
      if (documentListSignature(docsRef.current) !== documentListSignature(cachedDocs)) {
        setJobDocs(cachedDocs);
      }
      setDocsLoaded(true);
    }
    if (cachedReqs) {
      setJobRequirements(cachedReqs);
    }
  }, [cachedDocs, cachedReqs]);

  const checklistMatchesJob =
    jobId != null &&
    checklistMeta.jobId != null &&
    String(checklistMeta.jobId) === String(jobId);
  const jobMatches =
    Boolean(job && jobId != null && String(job.id) === String(jobId));
  const shipMatches =
    Boolean(selectedShip && jobId != null && String(selectedShip.jobId) === String(jobId));
  const previewItems = checklistMatchesJob ? items : [];
  const previewSections = checklistMatchesJob ? sections : [];

  const loadPreview = useCallback(
    async ({ isBackgroundPoll = false } = {}) => {
      if (!jobId) {
        setPreviewError('This preview has no inspection ID. Reopen the assigned inspection and try again.');
        return;
      }
      if (!isBackgroundPoll && !previewItems.length) {
        setRefreshingPreview(true);
      }
      if (!isBackgroundPoll) {
        setPreviewError('');
      }
      try {
        // 1. Fast document + verification sync (~500ms). Updates `jobDocs`,
        // `docVerification`, `checklistMeta.verificationComplete`, and `job`
        // immediately as soon as `/documents/list` returns, without waiting
        // for the heavier `/mobile/inspector/jobs/{jobId}` call.
        const prevSig = documentListSignature(docsRef.current);
        const docSyncPromise = token
          ? (syncJobDocuments
              ? syncJobDocuments(jobId, vesselId, { includeRequirements: !isBackgroundPoll })
              : Promise.all([
                  fetchDocumentsApi(token, { vesselId, jobId }),
                  fetchDocumentRequirementsApi(token, jobId).catch(() => []),
                ]).then(([docs, requirements]) => ({ docs, requirements }))
            )
              .then(({ docs, requirements }) => {
                if (Array.isArray(docs)) {
                  const nextSig = documentListSignature(docs);
                  if (!docsLoaded || prevSig !== nextSig) {
                    setJobDocs(docs);
                  }
                  setJobRequirements(Array.isArray(requirements) ? requirements : []);
                  setDocsLoaded(true);
                  return { ok: true, changed: prevSig !== nextSig };
                }
                return { ok: false, changed: false };
              })
              .catch(() => ({ ok: false, changed: false }))
          : Promise.resolve({ ok: false, changed: false });

        if (isBackgroundPoll) {
          // On background 3s poll ticks, only fetch the lightweight document
          // list unless the document state changed or the checklist isn't loaded.
          const docResult = await docSyncPromise;
          if (docResult.changed || !checklistMatchesJob) {
            await refreshChecklist(jobId);
          }
          return;
        }

        const [savedChecklist, inspection] = await Promise.all([
          refreshChecklist(jobId),
          loadJobDetails(jobId, vesselId),
          docSyncPromise,
        ]);
        const errors = [];
        if (!savedChecklist) errors.push('Saved checklist answers could not be refreshed from the server.');
        if (!inspection) errors.push('Inspection and vessel details could not be loaded from the server.');
        setPreviewError(errors.join(' '));
      } finally {
        setRefreshingPreview(false);
      }
    },
    [
      jobId,
      vesselId,
      token,
      docsLoaded,
      checklistMatchesJob,
      previewItems.length,
      syncJobDocuments,
      refreshChecklist,
      loadJobDetails,
    ]
  );

  // Automatic synchronization: refreshes immediately on focus (e.g. when
  // returning from Document Verification), polls every 3s while active in the
  // foreground, pauses in background/blur, and resumes on foreground.
  useAutoSync(loadPreview, { intervalMs: 3000, enabled: Boolean(token && jobId) });

  // Group preview sections & items by assigned Part (Part A, Part B, Part C, Part D, ...)
  const previewParts = useMemo(() => {
    const map = new Map();
    previewSections.forEach((sec, idx) => {
      const code = sec.part ? String(sec.part).toUpperCase() : 'A';
      const key = code || sec.assignmentId || sec.templateId || `part-${idx}`;
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          partCode: code,
          partLabel: `Part ${code}`,
          templateTitle: sec.templateTitle || sec.partTitle || `Part ${code} Checklist`,
          templateCode: sec.templateCode || '',
          sections: [],
          items: [],
        });
      }
      const p = map.get(key);
      p.sections.push(sec);
      p.items.push(...(sec.items || []));
    });
    return Array.from(map.values()).map((p) => {
      const total = p.items.length;
      const done = p.items.filter((i) => !!normalizeGrade(checklist[i.id] && checklist[i.id].status)).length;
      const jobStatus = String((job && job.status) || (selectedShip && selectedShip.inspectionStatus) || '').toLowerCase();
      const jobStage = String((job && (job.stage || job.workflowStage)) || (selectedShip && selectedShip.workflowStage) || '').toLowerCase();
      let status = 'Not Started';
      if (jobStatus === 'closed' || jobStatus === 'approved' || jobStage === 'completed' || jobStage === 'final_closure') {
        status = 'Verified';
      } else if (jobStatus === 'submitted' || jobStatus === 'under_review' || (total > 0 && done >= total)) {
        status = 'Completed';
      } else if (done > 0) {
        status = 'In Progress';
      }
      return {
        ...p,
        total,
        done,
        status,
      };
    });
  }, [previewSections, checklist, job, selectedShip]);

  const canEdit = !checklistIsReadOnly(job || selectedShip, checklistMeta);
  const canSubmitAsInspector = isInspectorAccount(inspector);
  const vesselName = (selectedShip && selectedShip.name) || (job && job.vesselName);
  const vesselImo = (selectedShip && selectedShip.imo) || (job && job.vesselImo);
  const vesselType = (selectedShip && selectedShip.type) || (job && job.vesselType);
  const vesselFlag = (selectedShip && selectedShip.flag) || (job && job.flag);

  const summary = useMemo(() => {
    const counts = { [GRADE.GREEN]: 0, [GRADE.AMBER]: 0, [GRADE.RED]: 0, [GRADE.NA]: 0 };
    let pending = 0;
    previewItems.forEach((i) => {
      const g = normalizeGrade(checklist[i.id] && checklist[i.id].status);
      if (g) counts[g] += 1;
      else pending += 1;
    });
    return { counts, pending };
  }, [previewItems, checklist]);

  const flaggedNoRemark = useMemo(
    () =>
      previewItems.filter(
        (i) => needsEvidence(checklist[i.id] && checklist[i.id].status) && !((checklist[i.id] && checklist[i.id].remark) || '').trim()
      ),
    [previewItems, checklist]
  );

  const flaggedNoPhoto = useMemo(
    () =>
      previewItems.filter(
        (i) => normalizeGrade(checklist[i.id] && checklist[i.id].status) === GRADE.RED && !(checklist[i.id] && checklist[i.id].photo)
      ),
    [previewItems, checklist]
  );

  // The backend's documented submission gates, checked here so the user is
  // told before a request is made:
  //   * the checklist must not be locked (submitted/completed);
  //   * certificate/document verification must have passed;
  //   * every mandatory item across Part A and Part B needs a response;
  //   * no answer may still be queued on the device.
  const mandatoryPending = useMemo(
    () =>
      previewItems.filter(
        (i) => i.mandatory !== false && !normalizeGrade(checklist[i.id] && checklist[i.id].status)
      ),
    [previewItems, checklist]
  );

  const docVerification = useMemo(
    () =>
      evaluateDocumentVerification({
        docs: docsLoaded ? jobDocs : null,
        requirements: docsLoaded ? jobRequirements : null,
        jobId,
        vesselId,
        checklistMeta: checklistMatchesJob ? checklistMeta : null,
        job: jobMatches ? job : shipMatches ? selectedShip : null,
      }),
    [
      docsLoaded,
      jobDocs,
      jobRequirements,
      jobId,
      vesselId,
      checklistMatchesJob,
      checklistMeta,
      jobMatches,
      job,
      shipMatches,
      selectedShip,
    ]
  );

  const blockReasons = useMemo(() => {
    const reasons = [];
    if (!jobId) reasons.push('This inspection has no job id.');
    if (!checklistMatchesJob) reasons.push('The loaded checklist does not belong to this inspection.');
    if (!canSubmitAsInspector) reasons.push('Only the assigned inspector can submit this inspection.');
    const activeJobRecord = jobMatches ? job : shipMatches ? selectedShip : job || selectedShip;
    const lifecycleLock = inspectionEditLock(activeJobRecord);
    if (lifecycleLock) reasons.push(lifecycleLock);
    if (checklistMeta.isLocked === true) {
      reasons.push(checklistMeta.lockReason || 'The checklist is locked by the server.');
    }
    if (docVerification.verificationPassed === false) {
      docVerification.blockReasons.forEach((r) => reasons.push(r));
    } else if (
      checklistMeta.canInspect === false &&
      checklistMeta.isLocked !== true &&
      !lifecycleLock
    ) {
      reasons.push(
        checklistMeta.lockReason || 'The server has not allowed this inspection to be executed.'
      );
    }
    if (!previewItems.length) reasons.push('The checklist is empty or has not been loaded.');
    if (mandatoryPending.length) {
      reasons.push(
        `${mandatoryPending.length} mandatory question${mandatoryPending.length === 1 ? '' : 's'} still ${
          mandatoryPending.length === 1 ? 'has' : 'have'
        } no answer.`
      );
    }
    if (pendingCount > 0) {
      reasons.push(
        `${pendingCount} answer${pendingCount === 1 ? '' : 's'} have not reached the server yet.`
      );
    }
    return Array.from(new Set(reasons));
  }, [
    jobId,
    checklistMeta.isLocked,
    checklistMeta.lockReason,
    checklistMeta.canInspect,
    docVerification,
    jobMatches,
    shipMatches,
    selectedShip,
    job,
    checklistMatchesJob,
    canSubmitAsInspector,
    previewItems.length,
    mandatoryPending.length,
    pendingCount,
  ]);

  const canSubmit = blockReasons.length === 0 && !loading;

  if (!selectedShip && !jobId) {
    return (
      <View style={styles.root}>
        <AppBar title="Inspection Preview" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Feather name="anchor" size={22} color={GRAY} />
          <Text style={styles.centerText}>Open an inspection from the Home tab first, then review and submit it.</Text>
          <Button title="Go to Home" onPress={() => navigation.navigate('Dashboard')} />
        </View>
      </View>
    );
  }

  async function submit() {
    if (blockReasons.length) {
      Alert.alert('Not ready to submit', blockReasons.join('\n\n'));
      return;
    }
    if (flaggedNoRemark.length || flaggedNoPhoto.length) {
      const bits = [];
      if (flaggedNoRemark.length) bits.push(`${flaggedNoRemark.length} RED/AMBER item(s) have no remark`);
      if (flaggedNoPhoto.length) bits.push(`${flaggedNoPhoto.length} RED item(s) have no photo`);
      Alert.alert(
        'Some findings are undocumented',
        `${bits.join(' and ')}. The server does not require these, but they may help the reviewer.`,
        [
          { text: 'Go back', style: 'cancel' },
          { text: 'Continue', onPress: () => doSubmit() },
        ]
      );
      return;
    }
    await doSubmit();
  }

  async function doSubmit() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    try {
      await submitInspection(jobId, vesselId);
      Alert.alert(
        'Inspection submitted',
        'The server accepted the inspection and created the Punch List for the reviewer.',
        [
          { text: 'View reports', onPress: () => navigation.navigate('Main', { screen: 'Status' }) },
          { text: 'Stay here', style: 'cancel' },
        ]
      );
    } catch (e) {
      console.error('Inspection submission failed:', e);
      Alert.alert(
        'Submission failed',
        `${e.message || 'The inspection could not be submitted.'}\n\nAny answers and photos already confirmed by the server are still saved. Review the error and retry when ready.`
      );
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  function editPart(part) {
    navigation.navigate('SectionChecklist', {
      jobId,
      vesselId,
      part,
      returnToPreview: true,
    });
  }

  return (
    <View style={styles.root}>
      <AppBar title="Inspection Preview" onBack={() => navigation.goBack()} />
      <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <ConnectionBanner />

      {/* Summary header */}
      <View style={styles.headCard}>
        <Text style={styles.headTitle}>Inspection Checklist Preview</Text>
        <Text style={styles.headSub} numberOfLines={2}>
          {vesselName || 'Vessel details unavailable'}{vesselImo ? ` • ${vesselImo}` : ''}
        </Text>
        <View style={styles.headMeta}>
          <Feather name="clipboard" size={11} color={GRAY} />
          <Text style={styles.headMetaText} numberOfLines={1}>
            {job && job.jobCode ? job.jobCode : (selectedShip && selectedShip.jobCode) || jobId || 'Job not linked'}
          </Text>
        </View>
        <Text style={styles.detailLine}>Inspection ID: {job && job.id ? job.id : jobId}</Text>
        {vesselId ? <Text style={styles.detailLine}>Vessel ID: {vesselId}</Text> : null}
        {vesselType ? <Text style={styles.detailLine}>Vessel type: {vesselType}</Text> : null}
        {vesselFlag ? <Text style={styles.detailLine}>Flag: {vesselFlag}</Text> : null}
        {job && job.status ? <Text style={styles.detailLine}>Inspection status: {job.status}</Text> : null}
        {job && job.stage ? <Text style={styles.detailLine}>Workflow stage: {job.stage}</Text> : null}
        <Text style={styles.detailLine}>
          Document verification:{' '}
          {docVerification.verificationPassed === true
            ? docVerification.requiredCount > 0
              ? `Verified (${docVerification.verifiedCount}/${docVerification.requiredCount} required)`
              : 'Complete'
            : docVerification.verificationPassed === false
            ? docVerification.requiredCount > 0
              ? `Incomplete (${docVerification.verifiedCount}/${docVerification.requiredCount} required verified)`
              : 'Incomplete'
            : 'Checking…'}
        </Text>
        {checklistMeta.templateName ? (
          <Text style={styles.template} numberOfLines={1}>{checklistMeta.templateName}</Text>
        ) : null}
      </View>

      {refreshingPreview ? (
        <View style={styles.refreshing}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.refreshingText}>Refreshing saved inspection data…</Text>
        </View>
      ) : null}
      {previewError ? (
        <View style={styles.blockBox}>
          <Text style={styles.blockText}>{previewError} The displayed answers are retained; retry to verify the latest server data.</Text>
          <Button title="Retry refresh" variant="secondary" onPress={loadPreview} loading={refreshingPreview} />
        </View>
      ) : null}

      {/* Grade counts */}
      <View style={styles.countRow}>
        <CountChip grade={GRADE.GREEN} count={summary.counts[GRADE.GREEN]} />
        <CountChip grade={GRADE.AMBER} count={summary.counts[GRADE.AMBER]} />
        <CountChip grade={GRADE.RED} count={summary.counts[GRADE.RED]} />
        <CountChip grade={GRADE.NA} count={summary.counts[GRADE.NA]} />
        <View style={[styles.countChip, { backgroundColor: '#EEF2FA', borderColor: '#DCE3F0' }]}>
          <Feather name="clock" size={12} color="#5B6B85" />
          <Text style={[styles.countNum, { color: '#5B6B85' }]}>{summary.pending}</Text>
          <Text style={[styles.countLabel, { color: '#5B6B85' }]}>Pending</Text>
        </View>
      </View>

      {pendingCount > 0 ? (
        <View style={styles.pendingBox}>
          <Feather name="cloud-off" size={15} color="#8A5A00" />
          <Text style={styles.pendingText}>
            {pendingCount} answer{pendingCount === 1 ? '' : 's'} are still waiting for the server. They are sent before the inspection is submitted.
          </Text>
        </View>
      ) : null}

      {/* Per-Part summary (Part A, Part B, Part C, Part D, ...) */}
      {previewParts.map((part) => (
        <View key={part.id} style={styles.partBlock}>
          <View style={styles.partHeaderRow}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.partTitle}>
                {part.partLabel} – {part.templateTitle}
              </Text>
              <Text style={styles.partSubTitle}>
                {part.templateCode ? `${part.templateCode} • ` : ''}
                {part.done} of {part.total} Completed • Status: {part.status}
              </Text>
            </View>
          </View>
          {part.items.map((i) => {
            const v = checklist[i.id] || {};
            const g = normalizeGrade(v.status);
            const meta = g ? GRADE_META[g] : null;
            const evidence = Array.isArray(v.photoEvidence) ? v.photoEvidence : [];
            return (
              <View key={i.id} style={styles.row}>
                <View style={[styles.dot, { backgroundColor: meta ? meta.solid : '#CBD5E1' }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={2}>{i.name}</Text>
                  {i.detail ? <Text style={styles.itemDetail}>{i.detail}</Text> : null}
                  {v.measurementReading ? (
                    <Text style={styles.remark}>Measurement: {v.measurementReading}</Text>
                  ) : null}
                  {v.remark ? <Text style={styles.remark} numberOfLines={3}>{v.remark}</Text> : null}
                  {evidence.length ? (
                    <View style={styles.evidenceList}>
                      {v.photo ? (
                        <Image
                          source={photoSource(v.photo, token)}
                          style={styles.evidencePhoto}
                          resizeMode="contain"
                          accessibilityLabel={`Photo evidence for ${i.name}`}
                        />
                      ) : null}
                      {evidence.map((entry, index) => {
                        const reference =
                          (typeof entry === 'string'
                            ? entry
                            : entry &&
                              (entry.originalFilename || entry.filename || entry.storageFilename || entry.url)) ||
                          `Evidence ${index + 1}`;
                        return (
                          <Text key={`${i.id}-evidence-${index}`} style={styles.evidenceRef}>
                            Photo/document reference: {String(reference)}
                          </Text>
                        );
                      })}
                    </View>
                  ) : v.photo ? (
                    <>
                      <Image
                        source={photoSource(v.photo, token)}
                        style={styles.evidencePhoto}
                        resizeMode="contain"
                        accessibilityLabel={`Photo evidence for ${i.name}`}
                      />
                      <Text style={styles.evidenceRef}>Photo evidence attached.</Text>
                    </>
                  ) : null}
                  {g === GRADE.RED ? (
                    <Text style={[styles.tag, v.photo ? styles.tagOk : styles.tagMissing]}>
                      {v.photo ? 'Photo attached' : 'No photo'}
                    </Text>
                  ) : null}
                </View>
                <Text style={[styles.status, { color: meta ? meta.fg : '#8A94A8' }]}>
                  {meta ? meta.label : 'PENDING'}
                </Text>
              </View>
            );
          })}
        </View>
      ))}

      {!previewItems.length ? (
        <View style={styles.headCard}>
          <Text style={styles.label}>No checklist has been loaded for this inspection yet.</Text>
        </View>
      ) : null}

      {blockReasons.length ? (
        <View style={styles.blockBox}>
          <View style={styles.blockHead}>
            <Feather name="slash" size={15} color="#B42318" />
            <Text style={styles.blockTitle}>Submission blocked</Text>
          </View>
          {blockReasons.map((reason) => (
            <Text key={reason} style={styles.blockText}>• {reason}</Text>
          ))}
        </View>
      ) : null}

      {previewParts.map((part) => (
        <Button
          key={`edit-btn-${part.id}`}
          title={`Edit ${part.partLabel} Checklist (${part.done}/${part.total})`}
          variant="secondary"
          onPress={() => editPart(part.partCode)}
          disabled={!canEdit}
        />
      ))}
      {canSubmitAsInspector ? (
        <>
          <Button title="Submit Inspection" onPress={submit} loading={loading} disabled={!canSubmit} />
          <Text style={styles.note}>
            Submitting sends the inspection to the server, which then creates the Punch List for the reviewer.
          </Text>
        </>
      ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  container: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  centerText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: GRAY, textAlign: 'center', lineHeight: 20 },

  headCard: {
    backgroundColor: '#F4F7FF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D6E2FF',
    padding: 12,
    marginVertical: 8,
  },
  headTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 18, color: NAVY },
  headSub: { fontFamily: FONT_FAMILY.bold, fontSize: 13, color: BLUE, marginTop: 2 },
  headMeta: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  headMetaText: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: GRAY, marginLeft: 5 },
  detailLine: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: GRAY, marginTop: 4 },
  template: { fontFamily: FONT_FAMILY.bold, fontSize: 11.5, color: GRAY, marginTop: 6 },
  refreshing: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 10 },
  refreshingText: { fontFamily: FONT_FAMILY.bold, color: BLUE, fontSize: 12.5 },

  countRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 },
  countChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: 1, borderRadius: 999,
    paddingHorizontal: 10, paddingVertical: 6,
  },
  countNum: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13 },
  countLabel: { fontFamily: FONT_FAMILY.extraBold, fontSize: 10.5 },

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
    marginVertical: 8,
  },
  pendingText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12, color: '#8A5A00', lineHeight: 17 },

  partBlock: { marginTop: 14 },
  partHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  partTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 15, color: NAVY },
  partSubTitle: { fontFamily: FONT_FAMILY.semiBold, fontSize: 12, color: BLUE, marginTop: 2 },

  row: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: '#fff', borderRadius: 12,
    borderWidth: 1, borderColor: BORDER,
    padding: 12, marginVertical: 5,
  },
  dot: { width: 12, height: 12, borderRadius: 6, marginTop: 3, marginRight: 9 },
  name: { fontFamily: FONT_FAMILY.bold, fontSize: 14.5, color: NAVY },
  itemDetail: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, marginTop: 3, lineHeight: 17 },
  remark: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: GRAY, marginTop: 3, lineHeight: 17 },
  evidenceList: { marginTop: 7 },
  evidencePhoto: { width: '100%', height: 160, marginTop: 5, borderRadius: 8, backgroundColor: '#F4F7FF' },
  evidenceRef: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: GRAY, marginTop: 4 },
  tag: { fontFamily: FONT_FAMILY.bold, fontSize: 11.5, marginTop: 3 },
  tagOk: { color: '#15803D' },
  tagMissing: { color: '#B26A00' },
  status: { fontFamily: FONT_FAMILY.extraBold, fontSize: 12, marginLeft: 8, marginTop: 2 },

  label: { fontFamily: FONT_FAMILY.bold, fontSize: 13, color: NAVY },
  note: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, textAlign: 'center', marginTop: 8, lineHeight: 17 },
  editHint: { fontFamily: FONT_FAMILY.regular, color: GRAY, textAlign: 'center', fontSize: 12, marginBottom: 4 },

  blockBox: {
    backgroundColor: '#FFF5F5',
    borderWidth: 1,
    borderColor: '#FFD9D9',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginVertical: 10,
  },
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 4 },
  blockTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13, color: '#B42318' },
  blockText: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: '#8A2B24', lineHeight: 18, marginTop: 2 },
});
