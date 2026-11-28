import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  RefreshControl,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import DocumentPreview from '../components/DocumentPreview';
import { useInspection } from '../services/InspectionContext';
import { useAutoSync } from '../services/useAutoSync';
import { FONT_FAMILY } from '../theme/typography';
import {
  fetchDocumentsApi,
  fetchDocumentApi,
  fetchVesselActivityApi,
  reviewDocumentApi,
  checkDocumentAccessApi,
  downloadDocumentFileApi,
  documentKind,
  guessMimeType,
  addLocalNotification,
  documentAuditTrail,
  documentListSignature,
  docStatusMeta,
  formatDate,
  formatDateTime,
  formatFileSize,
  humanizeLabel,
  isDocumentVerifier,
  ApiError,
  DOC_DECISION,
  DOC_STATUS,
} from '../services/api';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';
const CARD_BG = '#F7F9FF';

// The three inspector actions. "Reject" and "Request Correction" are genuinely
// different intents for the inspector, but the backend's ReviewDocumentDto
// accepts only `accepted` / `returned`, so both record `returned`. The reason
// the inspector types is what the server stores and what the owner reads.
const ACTIONS = [
  { key: 'verify', label: 'Verify Document', icon: 'check-circle', decision: DOC_DECISION.ACCEPT, tone: 'success' },
  { key: 'correction', label: 'Request Correction', icon: 'edit-3', decision: DOC_DECISION.RETURN, tone: 'warn' },
  { key: 'reject', label: 'Reject Document', icon: 'x-circle', decision: DOC_DECISION.RETURN, tone: 'danger' },
];

const TONES = {
  success: { bg: '#16A34A', fg: '#FFFFFF', border: '#16A34A' },
  warn: { bg: '#FFF4E0', fg: '#B26A00', border: '#F2D9A6' },
  danger: { bg: '#FFF0F0', fg: '#E5484D', border: '#F6C9C9' },
};

// An audit entry that represents a verification decision rather than an upload.
function isReviewEntry(a) {
  const t = String(a.actionType || '').toLowerCase();
  const s = String(a.newStatus || '').toLowerCase();
  return (
    t.includes('review') ||
    ['accepted', 'verified', 'returned', 'rejected', 'requires_correction', 'returned_for_correction'].includes(s)
  );
}

function DetailRow({ icon, label, value, tone }) {
  return (
    <View style={styles.detailRow}>
      <Feather name={icon} size={13} color={GRAY} style={styles.detailIcon} />
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, tone ? { color: tone } : null]} numberOfLines={2}>
        {value || '—'}
      </Text>
    </View>
  );
}

export default function DocumentReviewScreen({ route, navigation }) {
  const documentId = route?.params?.documentId;
  const jobId = route?.params?.jobId != null ? route.params.jobId : null;
  const routeVesselId = route?.params?.vesselId != null ? route.params.vesselId : null;
  const {
    token,
    inspector,
    selectedShip,
    jobDocsByJobId,
    syncJobDocuments,
    loadJobDetails,
    refreshChecklist,
  } = useInspection();
  const canVerify = isDocumentVerifier(inspector);

  const initialCachedDoc =
    jobId != null &&
    jobDocsByJobId &&
    Array.isArray(jobDocsByJobId[String(jobId)])
      ? jobDocsByJobId[String(jobId)].find((row) => String(row.id) === String(documentId)) || null
      : null;

  const [doc, setDoc] = useState(() => initialCachedDoc);
  const [activity, setActivity] = useState([]);
  const [loading, setLoading] = useState(() => !initialCachedDoc);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(null);
  const [accessBusy, setAccessBusy] = useState(false);
  const [accessMsg, setAccessMsg] = useState('');
  // Real page count for this document, reported by the preview once it has read
  // the downloaded file. `null` until then, and stays null when the file has no
  // determinable count (the API itself never sends one).
  const [pageCount, setPageCount] = useState(null);
  const docRef = useRef(doc);
  docRef.current = doc;

  const load = useCallback(
    async (arg) => {
      const isBackgroundPoll = Boolean(
        arg === true || (arg && typeof arg === 'object' && arg.isBackgroundPoll)
      );
      if (!token || documentId == null) {
        setLoading(false);
        return;
      }
      if (!isBackgroundPoll && !docRef.current) setLoading(true);
      if (!isBackgroundPoll) setError('');
      try {
        const knownVesselId =
          routeVesselId != null
            ? routeVesselId
            : docRef.current && docRef.current.vesselId != null
            ? docRef.current.vesselId
            : null;

        const docPromise = (async () => {
          if (jobId != null) {
            const list = syncJobDocuments
              ? (await syncJobDocuments(jobId, routeVesselId)).docs
              : await fetchDocumentsApi(token, { vesselId: routeVesselId, jobId });
            const found = (list || []).find((row) => String(row.id) === String(documentId));
            if (!found) {
              throw new ApiError(
                'This document does not belong to the selected inspection.',
                404,
                'NOT_IN_JOB'
              );
            }
            return found;
          }
          return fetchDocumentApi(token, documentId);
        })();

        const activityPromise =
          knownVesselId != null
            ? fetchVesselActivityApi(token, knownVesselId).catch(() => null)
            : Promise.resolve(null);

        const [d, preloadedActivity] = await Promise.all([docPromise, activityPromise]);

        if (
          !docRef.current ||
          documentListSignature([docRef.current]) !== documentListSignature([d])
        ) {
          setDoc(d);
        }
        setError('');

        const vesselId = d && d.vesselId != null ? d.vesselId : knownVesselId;
        if (preloadedActivity) {
          setActivity(documentAuditTrail(preloadedActivity, d.id));
        } else if (vesselId != null) {
          try {
            const items = await fetchVesselActivityApi(token, vesselId);
            setActivity(documentAuditTrail(items, d.id));
          } catch {
            if (!isBackgroundPoll) setActivity([]);
          }
        }
      } catch (e) {
        if (!isBackgroundPoll || !docRef.current) {
          setError(e.message || 'Could not load this document.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, documentId, jobId, routeVesselId, syncJobDocuments]
  );

  // Automatic synchronization: re-reads immediately on focus and polls every 3s
  // while active in the foreground so a reviewer decision on the website is
  // reflected on this screen within 1–3 seconds without a manual refresh.
  useAutoSync(load, { intervalMs: 3000, enabled: Boolean(token && documentId != null) });

  async function submit(action) {
    setBusy(action.key);
    try {
      await reviewDocumentApi(token, doc.id, { decision: action.decision, comments: remarks.trim() });
      setRemarks('');
      // Re-read the real server state — the app never assumes an outcome.
      const targetJobId =
        jobId != null
          ? jobId
          : doc && doc.jobId != null
          ? doc.jobId
          : selectedShip && selectedShip.jobId != null
          ? selectedShip.jobId
          : null;
      const targetVesselId =
        doc && doc.vesselId != null
          ? doc.vesselId
          : routeVesselId != null
          ? routeVesselId
          : selectedShip && selectedShip.id != null
          ? selectedShip.id
          : null;
      await Promise.all([
        load(true),
        targetJobId != null && syncJobDocuments
          ? syncJobDocuments(targetJobId, targetVesselId, { includeRequirements: true }).catch(() => null)
          : null,
        targetJobId != null && refreshChecklist
          ? refreshChecklist(targetJobId).catch(() => null)
          : null,
        targetJobId != null && loadJobDetails
          ? loadJobDetails(targetJobId, targetVesselId).catch(() => null)
          : null,
      ]);
    } catch (e) {
      Alert.alert('Decision not recorded', e instanceof ApiError ? e.message : 'Unknown error. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  function handleAction(action) {
    if (!canVerify) {
      Alert.alert(
        'Not permitted',
        `Your account is not authorised to verify documents. This needs the Inspector role or the ` +
          `documents:verify permission. You are signed in as ${inspector?.role || 'an unknown role'}.`
      );
      return;
    }
    const negative = action.decision === DOC_DECISION.RETURN;
    if (negative && !remarks.trim()) {
      Alert.alert('Reason required', `Write the reason for "${action.label}" in the remarks box first.`);
      return;
    }
    const recorded = negative ? 'a "returned" decision' : 'an "accepted" (verified) decision';
    Alert.alert(
      `Confirm: ${action.label}`,
      `"${doc.title}" will be recorded as ${recorded} against ${inspector?.name || 'you'}` +
        `${inspector?.id != null ? ` (ID ${inspector.id})` : ''}.\n\n` +
        `Remarks: ${remarks.trim() || '(none)'}`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: action.label, style: negative ? 'destructive' : 'default', onPress: () => submit(action) },
      ]
    );
  }

  async function checkAccess() {
    setAccessBusy(true);
    setAccessMsg('');
    try {
      const file = await downloadDocumentFileApi(token, doc, {
        recordDownload: true,
        inspector,
      });
      const resolvedMime =
        file.detectedMimeType ||
        doc.mimeType ||
        guessMimeType(doc) ||
        'application/octet-stream';
      const resolvedSize = file.size != null ? file.size : doc.fileSize;
      const summary = `Downloaded · ${resolvedMime}${resolvedSize ? ` · ${formatFileSize(resolvedSize)}` : ''}`;
      setAccessMsg(`${summary} · Tap to view in Downloads`);
    } catch (e) {
      const errMsg = e instanceof ApiError ? e.message : 'Could not open the file.';
      setAccessMsg(errMsg);
    } finally {
      setAccessBusy(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <AppBar title="Verify Document" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading document…</Text>
        </View>
      </View>
    );
  }

  if (error || !doc) {
    return (
      <View style={styles.container}>
        <AppBar title="Verify Document" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Feather name="alert-triangle" size={22} color="#E5484D" />
          <Text style={[styles.centerText, { color: '#E5484D' }]}>{error || 'Document not found.'}</Text>
          <TouchableOpacity style={styles.retry} onPress={() => load()} accessibilityRole="button">
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const meta = docStatusMeta(doc.status);
  const lastReview = activity.find(isReviewEntry) || null;
  const isVerified = doc.status === DOC_STATUS.VERIFIED;
  const isReturned = doc.status === DOC_STATUS.CORRECTION || doc.status === DOC_STATUS.REJECTED;

  return (
    <View style={styles.container}>
      <AppBar title="Verify Document" onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(true);
            }}
          />
        }
      >
        {/* Title + status */}
        <View style={styles.card}>
          <View style={styles.titleRow}>
            <Text style={styles.title} numberOfLines={3}>{doc.title}</Text>
            <View style={[styles.badge, { backgroundColor: meta.bg }]}>
              <Feather name={meta.icon} size={12} color={meta.fg} />
              <Text style={[styles.badgeText, { color: meta.fg }]}>{doc.statusLabel}</Text>
            </View>
          </View>
          <View style={styles.tagRow}>
            <View style={styles.tag}>
              <Feather name="tag" size={11} color={BLUE} />
              <Text style={styles.tagText}>{doc.documentTypeLabel}</Text>
            </View>
            {doc.isMandatory ? (
              <View style={[styles.tag, { backgroundColor: '#FFF1D6', borderColor: '#F2D9A6' }]}>
                <Feather name="alert-circle" size={11} color="#B26A00" />
                <Text style={[styles.tagText, { color: '#B26A00' }]}>Mandatory</Text>
              </View>
            ) : null}
            {doc.versionNumber ? (
              <View style={styles.tag}>
                <Feather name="layers" size={11} color={BLUE} />
                <Text style={styles.tagText}>Version {doc.versionNumber}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Real uploaded file (image / PDF / other), fetched with the inspector's
            token and shown in place of the old filename-only fallback. */}
        <Text style={styles.sectionTitle}>Document preview</Text>
        <DocumentPreview doc={doc} token={token} onPageCount={setPageCount} />
        <Text style={styles.previewNote}>
          {doc.mimeType || 'unknown type'}
          {pageCount ? ` · ${pageCount} page${pageCount === 1 ? '' : 's'}` : ''} · shown securely from the
          server with your signed-in access.
        </Text>

        {/* Secure access */}
        <TouchableOpacity
          style={styles.accessBtn}
          onPress={checkAccess}
          disabled={accessBusy}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Check secure download access for this document"
        >
          {accessBusy ? <ActivityIndicator color={BLUE} size="small" /> : <Feather name="download" size={15} color={BLUE} />}
          <Text style={styles.accessBtnText}>Secure download check</Text>
        </TouchableOpacity>
        {accessMsg ? (
          <TouchableOpacity
            style={styles.accessNotifyBanner}
            onPress={() => navigation.navigate('Main', { screen: 'Downloads' })}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Open Downloads to view downloaded document"
          >
            <Feather name="download" size={14} color={BLUE} />
            <Text style={styles.accessMsg}>{accessMsg}</Text>
            <Feather name="chevron-right" size={15} color={BLUE} />
          </TouchableOpacity>
        ) : null}

        {/* Vessel + document details */}
        <Text style={styles.sectionTitle}>Vessel & document</Text>
        <View style={styles.card}>
          <DetailRow icon="anchor" label="Vessel" value={doc.vesselName} />
          <DetailRow icon="hash" label="IMO" value={doc.imo ? doc.imo.replace('IMO ', '') : null} />
          <DetailRow icon="flag" label="Flag state" value={doc.flag} />
          <DetailRow icon="navigation" label="Vessel type" value={doc.vesselType} />
          <DetailRow icon="briefcase" label="Job" value={doc.jobCode || (doc.jobId != null ? `#${doc.jobId}` : null)} />
          <DetailRow
            icon="check-square"
            label="Requirement"
            value={doc.requirement ? `${doc.requirement.title}${doc.isMandatory ? ' (mandatory)' : ''}` : null}
          />
          <DetailRow icon="file-text" label="File" value={doc.fileName} />
          <DetailRow
            icon="copy"
            label="Pages"
            value={pageCount ? String(pageCount) : null}
          />
          <DetailRow icon="database" label="Size" value={doc.fileSize ? formatFileSize(doc.fileSize) : null} />
          <DetailRow icon="user" label="Uploaded by" value={doc.uploadedBy} />
          <DetailRow icon="calendar" label="Uploaded on" value={formatDate(doc.uploadedAt)} />
          <DetailRow
            icon="clock"
            label="Expiry"
            value={doc.expiryDate ? formatDate(doc.expiryDate) : null}
            tone={doc.isExpired ? '#E5484D' : doc.isDueSoon ? '#B26A00' : null}
          />
          {doc.uploadNotes ? <DetailRow icon="message-square" label="Upload notes" value={doc.uploadNotes} /> : null}
        </View>

        {/* Verification outcome recorded on the server */}
        {isVerified && lastReview ? (
          <View style={[styles.outcome, { backgroundColor: '#E9F9EF', borderColor: '#BEE9CD' }]}>
            <Feather name="check-circle" size={16} color="#16A34A" />
            <Text style={styles.outcomeText}>
              Verified by {lastReview.actorName || 'an inspector'}
              {lastReview.actorRole ? ` (${humanizeLabel(lastReview.actorRole)})` : ''} on{' '}
              {formatDateTime(lastReview.createdAt)}.
            </Text>
          </View>
        ) : null}

        {isReturned ? (
          <View style={[styles.outcome, { backgroundColor: '#FFF4E0', borderColor: '#F2D9A6' }]}>
            <Feather name="alert-circle" size={16} color="#B26A00" />
            <View style={styles.outcomeBody}>
              <Text style={styles.outcomeTitle}>Returned for correction</Text>
              <Text style={styles.outcomeMeta}>
                {lastReview
                  ? `By ${lastReview.actorName || 'an inspector'} on ${formatDateTime(lastReview.createdAt)}.`
                  : 'Recorded on the server.'}
              </Text>
              <Text style={styles.outcomeReason}>
                Reason: {lastReview && lastReview.reason ? lastReview.reason : 'No reason recorded.'}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Inspector decision */}
        <Text style={styles.sectionTitle}>Verification</Text>
        <View style={styles.card}>
          {!canVerify ? (
            <View style={styles.lockedNote}>
              <Feather name="lock" size={14} color="#B26A00" />
              <Text style={styles.lockedText}>
                Your account is not authorised to verify documents. Verification needs the Inspector role or
                the documents:verify permission. You are signed in as {inspector?.role || 'an unknown role'} —
                the actions below are disabled.
              </Text>
            </View>
          ) : null}

          <Text style={styles.remarksLabel}>Remarks / comments</Text>
          <TextInput
            style={styles.remarks}
            value={remarks}
            onChangeText={setRemarks}
            placeholder="Add the verification note or the reason for returning this document…"
            placeholderTextColor="#9AA6BC"
            multiline
            numberOfLines={4}
            editable={canVerify && !busy}
            accessibilityLabel="Verification remarks"
          />
          <Text style={styles.remarksHint}>
            A reason is required to reject or request a correction.
            {canVerify && inspector
              ? ` Recorded against ${inspector.name}${inspector.id != null ? ` (ID ${inspector.id})` : ''}.`
              : ''}
          </Text>

          <View style={styles.actions}>
            {isVerified ? (
              <View style={styles.lockedNote}>
                <Feather name="lock" size={14} color="#B26A00" />
                <Text style={styles.lockedText}>
                  This certificate has been verified and is locked. Contact an authorized reviewer or administrator if a correction is required.
                </Text>
              </View>
            ) : null}

            {ACTIONS.map((a) => {
              const tone = TONES[a.tone];
              const disabled = !canVerify || !!busy || isVerified;
              return (
                <TouchableOpacity
                  key={a.key}
                  style={[styles.action, { backgroundColor: tone.bg, borderColor: tone.border }, disabled && styles.actionDisabled]}
                  onPress={() => handleAction(a)}
                  disabled={disabled}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityState={{ disabled }}
                  accessibilityLabel={a.label}
                >
                  {busy === a.key ? (
                    <ActivityIndicator color={tone.fg} size="small" />
                  ) : (
                    <>
                      <Feather name={a.icon} size={15} color={tone.fg} />
                      <Text style={[styles.actionText, { color: tone.fg }]}>{a.label}</Text>
                    </>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={styles.mappingNote}>
            The backend accepts two review decisions — <Text style={styles.mono}>accepted</Text> and{' '}
            <Text style={styles.mono}>returned</Text>. Reject and Request Correction therefore both record a
            "returned" decision; your reason is what distinguishes them for the owner.
          </Text>
        </View>

        {/* Audit history */}
        <Text style={styles.sectionTitle}>Audit history</Text>
        <View style={styles.card}>
          {activity.length === 0 ? (
            <Text style={styles.emptyAudit}>No status changes recorded for this document yet.</Text>
          ) : (
            activity.map((a, i) => (
              <View key={a.id != null ? String(a.id) : String(i)} style={styles.auditRow}>
                <View style={styles.auditDot}>
                  <Feather name={isReviewEntry(a) ? 'git-commit' : 'upload-cloud'} size={12} color={BLUE} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.auditTitle}>
                    {isReviewEntry(a) ? 'Verification decision' : humanizeLabel(a.actionType)}
                  </Text>
                  <Text style={styles.auditMeta}>
                    {a.previousStatus ? `${humanizeLabel(a.previousStatus)} → ` : ''}
                    {humanizeLabel(a.newStatus) || 'recorded'}
                    {a.actorName ? ` · ${a.actorName}` : ''}
                    {a.actorRole ? ` (${humanizeLabel(a.actorRole)})` : ''}
                  </Text>
                  {a.reason ? <Text style={styles.auditReason}>{a.reason}</Text> : null}
                  <Text style={styles.auditDate}>{formatDateTime(a.createdAt)}</Text>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 34 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 10, backgroundColor: '#FFFFFF' },
  centerText: { fontFamily: FONT_FAMILY.regular, fontSize: 13.5, color: GRAY, textAlign: 'center', lineHeight: 20 },
  retry: { backgroundColor: BLUE, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 9 },
  retryText: { fontFamily: FONT_FAMILY.bold, color: '#FFFFFF', fontSize: 13 },

  card: {
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 14,
    marginBottom: 4,
  },

  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  title: { flex: 1, fontFamily: FONT_FAMILY.extraBold, fontSize: 16.5, color: NAVY, lineHeight: 22 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  badgeText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11 },

  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  tag: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#EAF2FF', borderWidth: 1, borderColor: '#CFE0FF',
    borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4,
  },
  tagText: { fontFamily: FONT_FAMILY.bold, fontSize: 11.5, color: NAVY },

  sectionTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13, color: NAVY, marginTop: 18, marginBottom: 8, letterSpacing: 0.2 },

  previewNote: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#8A94A8', marginTop: 6, paddingHorizontal: 2, lineHeight: 16 },

  accessBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderColor: '#CFE0FF', backgroundColor: '#F2F7FF',
    borderRadius: 12, paddingVertical: 12, marginTop: 10,
  },
  accessBtnText: { fontFamily: FONT_FAMILY.extraBold, color: BLUE, fontSize: 13.5 },
  accessNotifyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#EEF5FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 8,
  },
  accessMsg: { flex: 1, fontFamily: FONT_FAMILY.semiBold, fontSize: 12, color: NAVY },

  detailRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#EAF0FB' },
  detailIcon: { marginTop: 2, width: 18 },
  detailLabel: { width: 96, fontFamily: FONT_FAMILY.semiBold, fontSize: 12.5, color: GRAY },
  detailValue: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 12.5, color: NAVY, textAlign: 'right' },

  outcome: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 9,
    borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 12,
  },
  outcomeTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13, color: '#8A5A00', marginBottom: 2 },
  outcomeText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: NAVY, lineHeight: 18 },
  outcomeBody: { flex: 1 },
  outcomeMeta: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: NAVY, lineHeight: 18 },
  outcomeReason: { fontFamily: FONT_FAMILY.regularItalic, fontSize: 12.5, color: '#8A5A00', marginTop: 5, lineHeight: 18 },

  lockedNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: '#FFF7E6', borderWidth: 1, borderColor: '#F2D9A6', borderRadius: 10, padding: 10, marginBottom: 12 },
  lockedText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12, color: '#8A5A00', lineHeight: 17 },

  remarksLabel: { fontFamily: FONT_FAMILY.extraBold, fontSize: 12, color: NAVY, marginBottom: 6 },
  remarks: {
    borderWidth: 1, borderColor: BORDER, borderRadius: 12, backgroundColor: '#FFFFFF',
    paddingHorizontal: 12, paddingVertical: 10, minHeight: 92, textAlignVertical: 'top',
    fontFamily: FONT_FAMILY.regular, fontSize: 14, color: NAVY,
  },
  remarksHint: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#8A94A8', marginTop: 6, lineHeight: 16 },

  actions: { gap: 8, marginTop: 14 },
  action: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderRadius: 12, paddingVertical: 13,
  },
  actionDisabled: { opacity: 0.45 },
  actionText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 14 },

  mappingNote: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#8A94A8', lineHeight: 16, marginTop: 12 },
  mono: { fontFamily: FONT_FAMILY.extraBold, color: GRAY },

  emptyAudit: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: GRAY, textAlign: 'center', paddingVertical: 8 },
  auditRow: { flexDirection: 'row', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#EAF0FB' },
  auditDot: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#EAF2FF', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  auditTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 12.5, color: NAVY },
  auditMeta: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, marginTop: 2, lineHeight: 17 },
  auditReason: { fontFamily: FONT_FAMILY.regularItalic, fontSize: 12, color: NAVY, marginTop: 3, lineHeight: 17 },
  auditDate: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#8A94A8', marginTop: 4 },
});
