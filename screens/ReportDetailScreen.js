import React, { useCallback, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
  RefreshControl,
  Image,
  Linking,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AppBar from '../components/AppBar';
import ConnectionBanner from '../components/ConnectionBanner';
import { useInspection } from '../services/InspectionContext';
import { FONT_FAMILY } from '../theme/typography';
import {
  fetchReportDetailApi,
  formatDateTime,
  formatDate,
  ApiError,
} from '../services/api';
import { mediaUrlOf, fetchInspectorJobApi, fetchInspectorChecklistApi } from '../services/mobileApi';
import * as Sharing from 'expo-sharing';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';
const CARD_BG = '#F7F9FF';

export default function ReportDetailScreen({ route, navigation }) {
  const reportId = route?.params?.reportId;
  const { token } = useInspection();

  const [report, setReport] = useState(null);
  const [job, setJob] = useState(null);
  const [checklist, setChecklist] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (isRefresh) => {
    if (!token || reportId == null) {
      setLoading(false);
      return;
    }
    if (!isRefresh) setLoading(true);
    setError('');
    try {
      const data = await fetchReportDetailApi(token, reportId);
      setReport(data);
      const jobId = data && (data.jobId || (data.job && data.job.id) || data.inspectionJobId);
      if (jobId) {
        const [jobRes, checklistRes] = await Promise.allSettled([
          fetchInspectorJobApi(token, jobId),
          fetchInspectorChecklistApi(token, jobId),
        ]);
        if (jobRes.status === 'fulfilled') setJob(jobRes.value);
        if (checklistRes.status === 'fulfilled') setChecklist(checklistRes.value);
      }
    } catch (e) {
      setError(e.message || 'Could not load this report.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [token, reportId]);

  useFocusEffect(
    useCallback(() => {
      load(true);
    }, [load])
  );

  async function openReportFile() {
    if (!report || !report.fileUrl) {
      Alert.alert('Not available', 'This report does not have a downloadable file.');
      return;
    }
    const url = mediaUrlOf(report.fileUrl);
    if (!url) {
      Alert.alert('Error', 'Invalid file URL.');
      return;
    }
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        // Fallback to Linking.openURL for web or if sharing not available
        await Linking.openURL(url);
        return;
      }
      await Sharing.shareAsync(url, {
        mimeType: 'application/pdf',
        dialogTitle: report.title || 'Inspection Report',
      });
    } catch (e) {
      console.error('Failed to open/share report:', e);
      Alert.alert('Could not open report', 'Try opening it in a browser.');
    }
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <AppBar title="Report Detail" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading report…</Text>
        </View>
      </View>
    );
  }

  if (error || !report) {
    return (
      <View style={styles.container}>
        <AppBar title="Report Detail" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Feather name="alert-triangle" size={22} color="#E5484D" />
          <Text style={[styles.centerText, { color: '#E5484D' }]}>{error || 'Report not found.'}</Text>
          <TouchableOpacity style={styles.retry} onPress={() => load()} accessibilityRole="button">
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const vesselName = report.vesselName || 'Unknown vessel';
  const jobCode = report.jobCode ? `Job ${report.jobCode}` : 'No job code';
  const createdAt = formatDateTime(report.createdAt) || '—';
  const status = report.status ? String(report.status).replace(/_/g, ' ') : '—';

  return (
    <View style={styles.container}>
      <AppBar title="Report Detail" onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />
        }
      >
        <ConnectionBanner />

        {/* Report header */}
        <View style={styles.headerCard}>
          <View style={styles.headerTop}>
            <Text style={styles.reportTitle} numberOfLines={2}>{report.title || 'Inspection Report'}</Text>
            <View style={[styles.statusChip, { backgroundColor: '#EEF1F6' }]}>
              <Text style={styles.statusChipText}>{status}</Text>
            </View>
          </View>
          <View style={styles.headerMeta}>
            <View style={styles.metaRow}>
              <Feather name="anchor" size={13} color={GRAY} />
              <Text style={styles.metaText}>{vesselName}</Text>
            </View>
            <View style={styles.metaRow}>
              <Feather name="hash" size={13} color={GRAY} />
              <Text style={styles.metaText}>{jobCode}</Text>
            </View>
            <View style={styles.metaRow}>
              <Feather name="calendar" size={13} color={GRAY} />
              <Text style={styles.metaText}>Generated on {createdAt}</Text>
            </View>
          </View>
        </View>

        {/* Review status (from the linked inspection job) */}
        {job ? (
          <View style={styles.actionCard}>
            <Text style={styles.sectionTitle}>Review status</Text>
            <Text style={styles.metaText}>Status: {job.status ? String(job.status).replace(/_/g, ' ') : '—'}</Text>
            <Text style={styles.metaText}>Stage: {job.workflowStage ? String(job.workflowStage).replace(/_/g, ' ') : '—'}</Text>
          </View>
        ) : null}

        {/* Part-A & Part-B checklist results */}
        {checklist && Array.isArray(checklist.sections) && checklist.sections.length ? (
          <View style={styles.detailsCard}>
            <Text style={styles.sectionTitle}>Part-A & Part-B checklist</Text>
            {checklist.sections.map((section) => (
              <View key={section.id || section.title} style={{ marginBottom: 10 }}>
                <Text style={styles.sectionSubTitle}>
                  {section.title || section.partTitle || 'Section'}
                </Text>
                {(section.items || []).map((item) => {
                  const ans = checklist.responses && checklist.responses[item.id];
                  return (
                    <View key={item.id} style={styles.detailRow}>
                      <Text style={styles.detailLabel} numberOfLines={2}>
                        {item.requirementText || item.itemCode || item.id}
                      </Text>
                      <Text style={styles.detailValue}>{ans && ans.grade ? ans.grade : '—'}</Text>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        ) : null}

        {/* Download/Open section */}
        {report.fileUrl ? (
          <View style={styles.actionCard}>
            <Text style={styles.sectionTitle}>Report file</Text>
            <TouchableOpacity style={styles.downloadBtn} onPress={openReportFile} activeOpacity={0.85} accessibilityRole="button">
              <Feather name="download" size={18} color="#FFFFFF" />
              <Text style={styles.downloadBtnText}>Open / Download Report</Text>
            </TouchableOpacity>
            <Text style={styles.downloadHint}>Opens the PDF in your device's viewer or shares it to another app.</Text>
          </View>
        ) : (
          <View style={styles.actionCard}>
            <Text style={styles.sectionTitle}>Report file</Text>
            <View style={styles.noFile}>
              <Feather name="alert-triangle" size={18} color="#B26A00" />
              <Text style={styles.noFileText}>No downloadable file attached to this report.</Text>
            </View>
          </View>
        )}

        {/* Additional metadata if available */}
        {report.raw && (report.raw.approvedAt || report.raw.closedAt || report.raw.reviewHistory || report.raw.approvals) ? (
          <View style={styles.detailsCard}>
            <Text style={styles.sectionTitle}>Details</Text>
            {report.raw.approvedAt ? (
              <View style={styles.detailRow}>
                <Feather name="check-circle" size={13} color="#16A34A" />
                <Text style={styles.detailLabel}>Approved on</Text>
                <Text style={styles.detailValue}>{formatDateTime(report.raw.approvedAt)}</Text>
              </View>
            ) : null}
            {report.raw.closedAt ? (
              <View style={styles.detailRow}>
                <Feather name="archive" size={13} color={GRAY} />
                <Text style={styles.detailLabel}>Closed on</Text>
                <Text style={styles.detailValue}>{formatDateTime(report.raw.closedAt)}</Text>
              </View>
            ) : null}
            {report.raw.reviewHistory && Array.isArray(report.raw.reviewHistory) && report.raw.reviewHistory.length > 0 ? (
              <View style={styles.detailRow}>
                <Feather name="git-commit" size={13} color={BLUE} />
                <Text style={styles.detailLabel}>Review history</Text>
                <Text style={styles.detailValue}>{report.raw.reviewHistory.length} action{report.raw.reviewHistory.length > 1 ? 's' : ''}</Text>
              </View>
            ) : null}
            {report.raw.approvals && Array.isArray(report.raw.approvals) && report.raw.approvals.length > 0 ? (
              <View style={styles.detailRow}>
                <Feather name="award" size={13} color="#7C5CD6" />
                <Text style={styles.detailLabel}>Approvals</Text>
                <Text style={styles.detailValue}>{report.raw.approvals.length} approval{report.raw.approvals.length > 1 ? 's' : ''}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Raw data for debugging (optional) */}
        {/* 
        <View style={styles.debugCard}>
          <Text style={styles.sectionTitle}>Raw data (debug)</Text>
          <Text style={styles.debugText}>{JSON.stringify(report.raw, null, 2)}</Text>
        </View>
        */}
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

  headerCard: {
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  reportTitle: {
    flex: 1,
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 16.5,
    color: NAVY,
    lineHeight: 22,
    marginRight: 10,
  },
  statusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusChipText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11, color: GRAY },

  headerMeta: { gap: 6 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: GRAY },

  actionCard: {
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  sectionTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13, color: NAVY, marginBottom: 10, letterSpacing: 0.2 },
  sectionSubTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 13, color: NAVY, marginBottom: 4 },

  downloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: BLUE,
    borderRadius: 12,
    paddingVertical: 14,
  },
  downloadBtnText: { fontFamily: FONT_FAMILY.extraBold, color: '#FFFFFF', fontSize: 14 },
  downloadHint: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: GRAY, textAlign: 'center', marginTop: 8, lineHeight: 16 },

  noFile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  noFileText: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: '#B26A00', flex: 1 },

  detailsCard: {
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingVertical: 6,
  },
  detailLabel: { width: 96, fontFamily: FONT_FAMILY.semiBold, fontSize: 12.5, color: GRAY },
  detailValue: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 12.5, color: NAVY },

  debugCard: {
    backgroundColor: '#0F1D33',
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  debugText: { fontFamily: FONT_FAMILY.regular, fontSize: 10, color: '#8A94A8' },
});