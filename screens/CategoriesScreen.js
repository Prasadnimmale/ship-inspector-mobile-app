import React, { useCallback, useState } from 'react';
import { View, Text, Image, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AppBar from '../components/AppBar';
import ConnectionBanner from '../components/ConnectionBanner';
import { useInspection } from '../services/InspectionContext';
import { fetchAssignedInspectionsApi } from '../services/inspectionAccess';
import { mapJobToShip, assignmentImageUrl } from '../services/api';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#8A94A8';
const BLUE = '#1879D6';
const BORDER = '#E7EDF7';

function pillStyle(status) {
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

/**
 * Inspections — only the jobs actively assigned to the signed-in inspector.
 *
 * The authorisation source is the backend's inspector-scoped mobile dashboard
 * (GET /api/v1/mobile/inspector/dashboard), read through
 * services/inspectionAccess.js. The website's GET /api/v1/assignments answers
 * 403 for the inspector role, and the generic GET /api/v1/jobs listing is not
 * scoped to the caller, so neither is used here.
 */
export default function CategoriesScreen({ navigation }) {
  const { token, inspector, setInspector, setSelectedShip, resetInspection } = useInspection();
  const [refreshing, setRefreshing] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const result = await fetchAssignedInspectionsApi(token, { inspector });
      if (!inspector && result.inspector) setInspector(result.inspector);
      setJobs(result.jobs || []);
    } catch (e) {
      // Fail closed: never show a job when the backend could not confirm that
      // it is actively assigned to this inspector.
      setJobs([]);
      setError(e.message || 'Could not confirm your assigned inspections.');
    } finally {
      setLoading(false);
    }
  }, [token, inspector, setInspector]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  function openJob(job, index) {
    const ship = mapJobToShip(job, index);
    if (!ship) return;
    setSelectedShip(ship);
    resetInspection();
    navigation.navigate('InspectionDetails');
  }

  return (
    <SafeAreaView style={styles.safe} edges={['left', 'right']}>
      <AppBar title="My Inspections" showBack={false} />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
        showsVerticalScrollIndicator={false}
      >
        <ConnectionBanner />

        <Text style={styles.subtitle}>Inspections assigned to you</Text>

        {error ? (
          <View style={styles.errorBox}>
            <Feather name="alert-triangle" size={16} color="#E5484D" />
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={load} accessibilityRole="button">
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {loading && !jobs.length ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={BLUE} />
            <Text style={styles.loadingText}>Loading inspections…</Text>
          </View>
        ) : null}

        {!loading && !error && !jobs.length ? (
          <View style={styles.emptyBox}>
            <Feather name="inbox" size={18} color={GRAY} />
            <Text style={styles.emptyText}>No inspections are assigned to you yet.</Text>
          </View>
        ) : null}

        {jobs.map((job, idx) => {
          const stage = job.stage ? job.stage.replace(/_/g, ' ') : 'Assigned';
          const status = job.status ? job.status.replace(/_/g, ' ') : null;
          const pill = pillStyle(job.status || job.stage);
          const name = job.vesselName || 'Unnamed vessel';
          const thumbUri = assignmentImageUrl(job.attachmentImageUrl);
          const partBadges = Array.isArray(job.assignedChecklists) ? job.assignedChecklists : [];
          return (
            <TouchableOpacity
              key={job.id}
              style={styles.card}
              onPress={() => openJob(job, idx)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`Open inspection for ${name}`}
            >
              {thumbUri ? (
                <Image source={{ uri: thumbUri }} style={styles.thumbImage} resizeMode="cover" />
              ) : (
                <View style={styles.iconCircle}>
                  <Feather name="anchor" size={19} color={BLUE} />
                </View>
              )}
              <View style={styles.cardBody}>
                <Text style={styles.cardName} numberOfLines={1}>{name}</Text>
                <Text style={styles.cardMeta} numberOfLines={1}>
                  {job.jobCode ? `Job ${job.jobCode}` : ''}{job.vesselImo ? ` • IMO ${job.vesselImo}` : ''}
                </Text>
                {partBadges.length > 0 ? (
                  <View style={styles.partRow}>
                    {partBadges.map((pt) => (
                      <View key={pt.id || pt.partLabel} style={styles.partTag}>
                        <Text style={styles.partTagText} numberOfLines={1}>
                          {pt.partLabel}{pt.title && pt.title !== pt.partLabel ? ` · ${pt.title}` : ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                <View style={styles.cardFoot}>
                  <Text style={styles.cardCount} numberOfLines={1}>{stage}</Text>
                  <View style={[styles.chip, { backgroundColor: pill.bg }]}>
                    <Text style={[styles.chipText, { color: pill.fg }]} numberOfLines={1}>
                      {status || 'Assigned'}
                    </Text>
                  </View>
                </View>
              </View>
              <Feather name="chevron-right" size={20} color="#B4BECD" style={styles.chevron} />
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  container: { flex: 1, backgroundColor: '#fff' },
  content: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 110 },
  subtitle: { fontFamily: FONT_FAMILY.medium, fontSize: 13.5, color: GRAY, marginBottom: 12 },
  errorBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FFF5F5', borderRadius: 12,
    borderWidth: 1, borderColor: '#FFD9D9',
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 14,
  },
  errorText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: '#B42318', marginHorizontal: 8, lineHeight: 17 },
  retryBtn: { backgroundColor: '#E5484D', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  retryText: { fontFamily: FONT_FAMILY.bold, color: '#fff', fontSize: 12 },
  loadingBox: { alignItems: 'center', paddingVertical: 18 },
  loadingText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginTop: 8 },
  emptyBox: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#F7F9FC', borderRadius: 12,
    borderWidth: 1, borderColor: BORDER,
    paddingHorizontal: 12, paddingVertical: 18, marginVertical: 4,
  },
  emptyText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginLeft: 8 },
  card: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#fff', borderRadius: 16,
    borderWidth: 1, borderColor: BORDER,
    padding: 14, marginBottom: 10,
    elevation: 1,
    shadowColor: '#12233F', shadowOpacity: 0.05, shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  iconCircle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8F1FF' },
  thumbImage: { width: 48, height: 48, borderRadius: 12, backgroundColor: '#E8F1FF' },
  cardBody: { flex: 1, marginLeft: 12 },
  cardName: { fontFamily: FONT_FAMILY.bold, fontSize: 15, color: NAVY },
  cardMeta: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, marginTop: 2 },
  partRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 6 },
  partTag: {
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    maxWidth: '100%',
  },
  partTagText: { fontFamily: FONT_FAMILY.bold, fontSize: 10.5, color: BLUE },
  cardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  cardCount: { fontFamily: FONT_FAMILY.medium, fontSize: 11.5, color: GRAY, flexShrink: 1, marginRight: 8 },
  chip: { borderRadius: 20, paddingHorizontal: 9, paddingVertical: 3 },
  chipText: { fontFamily: FONT_FAMILY.bold, fontSize: 10.5 },
  chevron: { marginLeft: 6 },
});
