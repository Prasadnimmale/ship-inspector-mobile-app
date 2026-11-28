import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AppBar from '../components/AppBar';
import Button from '../components/Button';
import ConnectionBanner from '../components/ConnectionBanner';
import { useInspection } from '../services/InspectionContext';
import { useAutoSync } from '../services/useAutoSync';
import {
  fetchDocumentsApi,
  fetchDocumentRequirementsApi,
  documentListSignature,
  countDocumentsByGroup,
  assignmentImageUrl,
  DOC_GROUP,
  formatDate,
} from '../services/api';
import { fetchInspectorJobApi } from '../services/mobileApi';
import {
  inspectionReadiness,
  inspectionEditLock,
  readinessLabel,
  readinessTone,
  canNavigateToChecklist,
} from '../services/inspectionRules';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const CARD_BG = '#F4F7FF';
const CARD_BORDER = '#D6E2FF';

function statusPill(status) {
  switch (String(status || '').toLowerCase()) {
    case 'approved':
    case 'closed':
    case 'completed':
      return { bg: '#E3F7E9', fg: '#16A34A' };
    case 'returned':
      return { bg: '#FFE3E3', fg: '#E5484D' };
    case 'under_review':
    case 'submitted':
      return { bg: '#F3EEFF', fg: '#6D4AC4' };
    case 'active':
    case 'in_progress':
    case 'inspection':
    case 'pending':
      return { bg: '#FFF1D6', fg: '#E8930C' };
    case 'documents':
    case 'approval':
      return { bg: '#E8F0FE', fg: '#0B5CFF' };
    case 'rectification':
    case 'issues found':
      return { bg: '#FFE3E3', fg: '#E5484D' };
    default:
      return { bg: '#EEF1F6', fg: '#5B6B85' };
  }
}

const TONE = {
  success: { fg: '#15803D', bg: '#E3F7E9', border: '#9BDDB0', icon: 'check-circle' },
  warn: { fg: '#B26A00', bg: '#FFF1D6', border: '#F2D9A6', icon: 'clock' },
  danger: { fg: '#E5484D', bg: '#FFE3E3', border: '#F0B4B4', icon: 'x-circle' },
  neutral: { fg: '#5B6B85', bg: '#EEF1F6', border: '#DCE3F0', icon: 'info' },
};

function DetailItem({ icon, label, value, pill }) {
  return (
    <View style={styles.item}>
      <View style={styles.itemIcon}>
        <Feather name={icon} size={16} color={BLUE} />
      </View>
      <View style={styles.itemText}>
        <Text style={styles.itemLabel}>{label}</Text>
        {pill ? (
          <View style={[styles.pill, { backgroundColor: pill.bg }]}>
            <Text style={[styles.pillText, { color: pill.fg }]} numberOfLines={1}>{value}</Text>
          </View>
        ) : (
          <Text style={styles.itemValue} numberOfLines={2}>{value || '—'}</Text>
        )}
      </View>
    </View>
  );
}

/**
 * Inspection Details.
 *
 * Shows the vessel and its assigned job, a compact document-verification status
 * and a single gated action. The full document list lives on the Document
 * Verification screen — this screen deliberately does not duplicate it.
 */
export default function InspectionDetailsScreen({ navigation }) {
  const {
    selectedShip,
    token,
    inspector,
    syncJobState,
    jobDocsByJobId,
    jobReqsByJobId,
    syncJobDocuments,
  } = useInspection();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const jobId = selectedShip?.jobId || null;
  const vesselId = selectedShip?.id || null;
  const cachedDocs =
    jobId != null && jobDocsByJobId && Array.isArray(jobDocsByJobId[String(jobId)])
      ? jobDocsByJobId[String(jobId)]
      : null;
  const cachedReqs =
    jobId != null && jobReqsByJobId && Array.isArray(jobReqsByJobId[String(jobId)])
      ? jobReqsByJobId[String(jobId)]
      : null;

  const [liveDocs, setLiveDocs] = useState(() => cachedDocs || []);
  const [liveRequirements, setLiveRequirements] = useState(() => cachedReqs || []);
  const [docsLoading, setDocsLoading] = useState(() => !(cachedDocs && cachedDocs.length));
  const [docsError, setDocsError] = useState('');
  const [job, setJob] = useState(null);
  const [jobLoading, setJobLoading] = useState(false);

  const docsRef = useRef(liveDocs);
  docsRef.current = liveDocs;

  useEffect(() => {
    if (cachedDocs && documentListSignature(docsRef.current) !== documentListSignature(cachedDocs)) {
      setLiveDocs(cachedDocs);
      setDocsLoading(false);
    }
    if (cachedReqs) setLiveRequirements(cachedReqs);
  }, [cachedDocs, cachedReqs]);

  const contentW = width - 32; // 16px page gutter each side
  const imageH = Math.round(Math.min(260, Math.max(190, contentW * 0.62)));
  const twoCol = width >= 350;

  const loadDocs = useCallback(
    async ({ isBackgroundPoll = false } = {}) => {
      if (!token) {
        setDocsLoading(false);
        return;
      }
      if (!isBackgroundPoll && docsRef.current.length === 0) {
        setDocsLoading(true);
      }
      if (!isBackgroundPoll) setDocsError('');
      try {
        if (syncJobDocuments) {
          const { docs: docsList, requirements: reqList } = await syncJobDocuments(
            jobId,
            vesselId,
            { includeRequirements: !isBackgroundPoll }
          );
          if (
            docsRef.current.length === 0 ||
            documentListSignature(docsRef.current) !== documentListSignature(docsList)
          ) {
            setLiveDocs(docsList);
          }
          setLiveRequirements(reqList);
          const embDoc = (docsList || []).find((d) => d && d.inspectionJob);
          if (embDoc && embDoc.inspectionJob) {
            setJob((prev) =>
              prev ? { ...prev, ...embDoc.inspectionJob } : embDoc.inspectionJob
            );
          }
        } else if (jobId) {
          const [docsList, reqList] = await Promise.all([
            fetchDocumentsApi(token, { vesselId, jobId }),
            fetchDocumentRequirementsApi(token, jobId).catch(() => []),
          ]);
          setLiveDocs(docsList);
          setLiveRequirements(reqList);
        } else {
          const list = await fetchDocumentsApi(token, vesselId ? { vesselId } : {});
          setLiveDocs(list);
          setLiveRequirements([]);
        }
        setDocsError('');
      } catch (e) {
        if (!isBackgroundPoll || docsRef.current.length === 0) {
          setDocsError(e.message || 'Could not load the documents for this job.');
        }
      } finally {
        setDocsLoading(false);
      }
    },
    [token, jobId, vesselId, syncJobDocuments]
  );

  useAutoSync(loadDocs, { intervalMs: 3000, enabled: Boolean(token) });

  const loadJob = useCallback(async () => {
    if (!token || !jobId) {
      setJob(null);
      setJobLoading(false);
      return;
    }
    setJobLoading(true);
    try {
      const freshJob = await fetchInspectorJobApi(token, jobId);
      setJob(freshJob);
      if (freshJob && syncJobState) syncJobState(freshJob);
    } catch {
      setJob(null);
    } finally {
      setJobLoading(false);
    }
  }, [token, jobId, syncJobState]);

  useFocusEffect(
    useCallback(() => {
      loadJob();
    }, [loadJob])
  );

  const docs = liveDocs;

  const readiness = useMemo(
    () => inspectionReadiness(docs, undefined, liveRequirements),
    [docs, liveRequirements]
  );
  const counts = useMemo(() => countDocumentsByGroup(docs), [docs]);

  const stageLockReason = inspectionEditLock(job || selectedShip);
  const checklistReadOnly = Boolean(stageLockReason);
  const inspectionStatus = String((job && job.status) || selectedShip?.inspectionStatus || '').toLowerCase();
  const workflowStage = String((job && (job.stage || job.workflowStage)) || selectedShip?.workflowStage || '').toLowerCase();
  const requiresReinspectionAuthorization =
    inspectionStatus === 'closed' || inspectionStatus === 'completed' || workflowStage === 'completed';

  const tone = TONE[readinessTone(readiness)] || TONE.neutral;
  const stageValue = job && job.stage ? job.stage.replace(/_/g, ' ') : selectedShip?.status || 'New';
  const jobStatus = job && job.status ? job.status.replace(/_/g, ' ') : null;
  const stageInfo = statusPill(job && job.stage ? job.stage : selectedShip?.status);
  const jobStatusInfo = statusPill(job && job.status);

  const jobCode = (job && job.jobCode) || selectedShip?.jobCode || jobId || 'Not assigned';
  const jobTitle = (job && job.title) || '';
  const jobDate = job && job.createdAt ? formatDate(job.createdAt) : selectedShip?.date;
  const jobDue = job && job.dueDate ? formatDate(job.dueDate) : selectedShip?.dueDate;
  const vesselName = (job && job.vesselName) || selectedShip?.name;
  const vesselImo = job && job.vesselImo ? `IMO ${job.vesselImo}` : selectedShip?.imo;
  const vesselType = (job && job.vesselType) || selectedShip?.type;
  const projectTitle = (job && job.projectTitle) || selectedShip?.projectTitle || null;
  const heroAttachmentUri = assignmentImageUrl(
    (job && (job.attachmentImageUrl || job.projectImageUrl)) ||
      selectedShip?.attachmentImageUrl ||
      selectedShip?.projectImageUrl
  );
  const heroImageSource = heroAttachmentUri ? { uri: heroAttachmentUri } : selectedShip?.image;
  const assignedChecklists = useMemo(() => {
    if (job && Array.isArray(job.assignedChecklists) && job.assignedChecklists.length > 0) {
      return job.assignedChecklists;
    }
    if (selectedShip && Array.isArray(selectedShip.assignedChecklists)) {
      return selectedShip.assignedChecklists;
    }
    return [];
  }, [job, selectedShip]);
  const assignmentReason =
    (job && job.assignmentReason) || selectedShip?.assignmentReason || null;

  if (!selectedShip) {
    return (
      <View style={styles.root}>
        <AppBar title="Inspection Details" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Feather name="anchor" size={22} color={GRAY} />
          <Text style={styles.emptyText}>No vessel selected. Go back and choose one from the Home tab.</Text>
          <Button title="Go to Home" onPress={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <AppBar title="Inspection Details" onBack={() => navigation.goBack()} />

      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(24, insets.bottom + 20) }]}
        showsVerticalScrollIndicator={false}
      >
        <ConnectionBanner onRetry={loadDocs} />

        {/* Vessel image */}
        <Image source={heroImageSource} style={[styles.image, { height: imageH }]} resizeMode="cover" />

        {/* Vessel identity */}
        <View style={styles.titleBlock}>
          <Text style={styles.vesselName} numberOfLines={2}>{vesselName}</Text>
          <Text style={styles.vesselSub} numberOfLines={1}>
            {[vesselImo, vesselType].filter(Boolean).join(' • ') || 'Vessel details not recorded'}
          </Text>
          <View style={styles.pillRow}>
            <View style={[styles.statusPill, { backgroundColor: stageInfo.bg }]}>
              <Text style={[styles.statusPillText, { color: stageInfo.fg }]}>{stageValue}</Text>
            </View>
            {jobStatus ? (
              <View style={[styles.statusPill, { backgroundColor: jobStatusInfo.bg }]}>
                <Text style={[styles.statusPillText, { color: jobStatusInfo.fg }]}>
                  Status: {jobStatus}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Job + assignment */}
        <View style={[styles.card, twoCol && styles.cardRow]}>
          <View style={[styles.col, twoCol && styles.colRow]}>
            <DetailItem icon="clipboard" label="Job ID" value={jobCode} />
            <DetailItem icon="calendar" label="Date" value={jobDate} />
            <DetailItem icon="user" label="Inspector" value={inspector?.name || 'Not signed in'} />
          </View>
          {twoCol ? <View style={styles.vDivider} /> : null}
          <View style={[styles.col, twoCol ? styles.colRow : styles.colStack]}>
            <DetailItem icon="map-pin" label="Location" value={selectedShip?.location || selectedShip?.port} />
            <DetailItem icon="flag" label="Flag" value={selectedShip?.flag} />
            <DetailItem icon="clock" label="Due" value={jobDue} />
          </View>
        </View>

        {projectTitle ? (
          <View style={styles.jobTitleBox}>
            <Feather name="briefcase" size={14} color={BLUE} />
            <Text style={styles.jobTitleText} numberOfLines={2}>
              Project: {projectTitle}
            </Text>
          </View>
        ) : null}

        {jobTitle ? (
          <View style={styles.jobTitleBox}>
            <Feather name="info" size={14} color={BLUE} />
            <Text style={styles.jobTitleText} numberOfLines={3}>{jobTitle}</Text>
          </View>
        ) : null}

        {assignmentReason ? (
          <View style={styles.jobTitleBox}>
            <Feather name="file-text" size={14} color={BLUE} />
            <Text style={styles.jobTitleText} numberOfLines={3}>
              Assignment note: {assignmentReason}
            </Text>
          </View>
        ) : null}

        {assignedChecklists.length > 0 ? (
          <View style={styles.assignedPartsCard}>
            <View style={styles.assignedPartsHead}>
              <Feather name="layers" size={15} color={BLUE} />
              <Text style={styles.assignedPartsTitle}>
                Assigned Checklists ({assignedChecklists.length})
              </Text>
            </View>
            {assignedChecklists.map((pt, index) => {
              const partStatus = pt.status ? String(pt.status).replace(/_/g, ' ') : 'assigned';
              const partPill = statusPill(pt.status);
              return (
                <View
                  key={pt.id || `${pt.partLabel}-${index}`}
                  style={[
                    styles.assignedPartRow,
                    index > 0 && styles.assignedPartRowBorder,
                  ]}
                >
                  <View style={styles.assignedPartBadge}>
                    <Text style={styles.assignedPartBadgeText}>
                      {pt.partLabel || `Part ${String.fromCharCode(65 + index)}`}
                    </Text>
                  </View>
                  <View style={styles.assignedPartInfo}>
                    <Text style={styles.assignedPartName} numberOfLines={2}>
                      {pt.title || pt.code || pt.partLabel}
                    </Text>
                    {pt.code ? (
                      <Text style={styles.assignedPartCode} numberOfLines={1}>
                        {pt.code}
                      </Text>
                    ) : null}
                  </View>
                  <View style={[styles.assignedPartStatus, { backgroundColor: partPill.bg }]}>
                    <Text style={[styles.assignedPartStatusText, { color: partPill.fg }]}>
                      {partStatus}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {/* Compact document-verification indicator */}
        <View style={[styles.docCard, { backgroundColor: tone.bg, borderColor: tone.border }]}>
          <View style={styles.docTop}>
            <View style={[styles.docIcon, { backgroundColor: 'rgba(255,255,255,0.7)' }]}>
              {docsLoading ? (
                <ActivityIndicator size="small" color={tone.fg} />
              ) : (
                <Feather name={tone.icon} size={16} color={tone.fg} />
              )}
            </View>
            <View style={styles.docText}>
              <Text style={[styles.docTitle, { color: tone.fg }]}>
                {docsLoading ? 'Checking documents…' : readinessLabel(readiness)}
              </Text>
              <Text style={styles.docSub}>
                {docsError
                  ? docsError
                  : `${readiness.verified} of ${readiness.required} required verified` +
                    (readiness.rejected ? ` · ${readiness.rejected} need action` : '') +
                    (readiness.pending ? ` · ${readiness.pending} pending` : '')}
              </Text>
            </View>
          </View>

          {docsError ? (
            <TouchableOpacity style={styles.docRetry} onPress={loadDocs} accessibilityRole="button">
              <Text style={[styles.docRetryText, { color: tone.fg }]}>Retry</Text>
            </TouchableOpacity>
          ) : null}

          <View style={styles.docCounts}>
            <View style={styles.docCount}>
              <Text style={styles.docCountNum}>{counts[DOC_GROUP.ALL]}</Text>
              <Text style={styles.docCountLabel}>Total</Text>
            </View>
            <View style={styles.docCount}>
              <Text style={[styles.docCountNum, { color: '#15803D' }]}>{counts[DOC_GROUP.VERIFIED]}</Text>
              <Text style={styles.docCountLabel}>Verified</Text>
            </View>
            <View style={styles.docCount}>
              <Text style={[styles.docCountNum, { color: '#B26A00' }]}>{counts[DOC_GROUP.NEEDS]}</Text>
              <Text style={styles.docCountLabel}>Pending</Text>
            </View>
            <View style={styles.docCount}>
              <Text style={[styles.docCountNum, { color: '#E5484D' }]}>{counts[DOC_GROUP.REJECTED]}</Text>
              <Text style={styles.docCountLabel}>Rejected</Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.docLink}
            onPress={() =>
              navigation.navigate('DocumentVerification', {
                group: DOC_GROUP.ALL,
                ...(jobId ? { jobId } : { vesselId }),
              })
            }
            accessibilityRole="button"
            accessibilityLabel="Open Document Verification"
          >
            <Text style={[styles.docLinkText, { color: tone.fg }]}>View Documents</Text>
            <Feather name="chevron-right" size={15} color={tone.fg} />
          </TouchableOpacity>
        </View>

        <View style={styles.actions}>
          <Button
            title={requiresReinspectionAuthorization ? 'Start Inspection' : checklistReadOnly ? 'View Checklist' : 'Start Inspection'}
            onPress={() => navigation.navigate('SectionChecklist', { jobId, vesselId })}
            disabled={
              !canNavigateToChecklist(jobId) ||
              jobLoading ||
              (requiresReinspectionAuthorization && checklistReadOnly)
            }
          />
          {checklistReadOnly ? (
            <Text style={styles.lockHint}>
              {requiresReinspectionAuthorization
                ? 'An authorized reviewer must reopen this completed inspection before you can start again.'
                : stageLockReason}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { padding: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 },
  emptyText: { fontFamily: FONT_FAMILY.regular, color: GRAY, fontSize: 14, textAlign: 'center', lineHeight: 20 },

  // Vessel
  image: { width: '100%', borderRadius: 16, backgroundColor: '#EAF2FF' },
  titleBlock: { marginTop: 14, marginBottom: 4 },
  vesselName: { fontFamily: FONT_FAMILY.extraBold, fontSize: 21, color: NAVY },
  vesselSub: { fontFamily: FONT_FAMILY.regular, fontSize: 13.5, color: GRAY, marginTop: 2 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  statusPill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  statusPillText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11.5 },

  jobTitleBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#D8E6FF',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  jobTitleText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 13, color: '#1B4A8A', lineHeight: 18 },

  assignedPartsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 14,
    marginTop: 12,
  },
  assignedPartsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  assignedPartsTitle: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 14,
    color: NAVY,
  },
  assignedPartRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
  },
  assignedPartRowBorder: {
    borderTopWidth: 1,
    borderTopColor: '#EEF2FA',
  },
  assignedPartBadge: {
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginRight: 10,
  },
  assignedPartBadgeText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 11.5,
    color: BLUE,
  },
  assignedPartInfo: {
    flex: 1,
    marginRight: 8,
  },
  assignedPartName: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
    color: NAVY,
  },
  assignedPartCode: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 11,
    color: GRAY,
    marginTop: 1,
  },
  assignedPartStatus: {
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  assignedPartStatusText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10.5,
    textTransform: 'capitalize',
  },

  // Details card
  card: {
    backgroundColor: CARD_BG,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 14,
    marginTop: 14,
    marginBottom: 8,
  },
  cardRow: { flexDirection: 'row' },
  col: { rowGap: 14 },
  colRow: { flex: 1 },
  colStack: { marginTop: 14 },
  vDivider: { width: 1, backgroundColor: CARD_BORDER, marginHorizontal: 12 },
  item: { flexDirection: 'row', alignItems: 'center' },
  itemIcon: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: '#E1ECFF',
    alignItems: 'center', justifyContent: 'center',
  },
  itemText: { flex: 1, marginLeft: 10 },
  itemLabel: { fontFamily: FONT_FAMILY.regular, color: GRAY, fontSize: 11.5 },
  itemValue: { fontFamily: FONT_FAMILY.bold, color: NAVY, fontSize: 14, marginTop: 1 },
  pill: { alignSelf: 'flex-start', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 3, marginTop: 3 },
  pillText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },

  // Document verification indicator
  docCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginTop: 14,
  },
  docTop: { flexDirection: 'row', alignItems: 'center' },
  docIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  docText: { flex: 1, marginLeft: 10 },
  docTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 14.5 },
  docSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: '#4A5B78', marginTop: 2 },
  docRetry: { alignSelf: 'flex-start', marginTop: 8 },
  docRetryText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 12.5 },

  docCounts: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.72)',
    borderRadius: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  docCount: { flex: 1, alignItems: 'center' },
  docCountNum: { fontFamily: FONT_FAMILY.extraBold, fontSize: 17, color: NAVY },
  docCountLabel: { fontFamily: FONT_FAMILY.medium, fontSize: 10.5, color: '#4A5B78', marginTop: 1 },

  docLink: { flexDirection: 'row', alignItems: 'center', marginTop: 12, alignSelf: 'flex-start' },
  docLinkText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13, marginRight: 2 },

  actions: { marginTop: 6 },
  lockHint: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: GRAY, textAlign: 'center', marginTop: 4, lineHeight: 16 },
});
