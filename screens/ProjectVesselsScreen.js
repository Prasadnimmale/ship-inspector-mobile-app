import React, { useCallback, useMemo, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AppBar from '../components/AppBar';
import ConnectionBanner from '../components/ConnectionBanner';
import { Images } from '../services/images';
import { useInspection } from '../services/InspectionContext';
import {
  fetchProjectByIdApi,
  projectImageUrl,
  mapVesselToShip,
  mapJobToShip,
  formatDate,
} from '../services/api';
import { fetchAssignedInspectionsApi } from '../services/inspectionAccess';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';
const CARD_BG = '#F7F9FF';

function statusPill(status) {
  switch (String(status || '').toLowerCase()) {
    case 'approved':
    case 'closed':
    case 'completed':
      return { bg: '#E3F7E9', fg: '#16A34A' };
    case 'returned':
    case 'rectification':
    case 'issues found':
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
    case 'document_verification':
    case 'approval':
    case 'planned':
      return { bg: '#E8F0FE', fg: '#0B5CFF' };
    default:
      return { bg: '#EEF1F6', fg: '#5B6B85' };
  }
}

export default function ProjectVesselsScreen({ route, navigation }) {
  const initialProject = route?.params?.project || null;
  const projectId =
    route?.params?.projectId != null
      ? route.params.projectId
      : initialProject && initialProject.id != null
      ? initialProject.id
      : null;

  const {
    token,
    inspector,
    setInspector,
    ships,
    setShips,
    setSelectedShip,
    resetInspection,
  } = useInspection();

  const [project, setProject] = useState(initialProject);
  const [loading, setLoading] = useState(!initialProject);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (isRefresh = false) => {
      if (!token) {
        setLoading(false);
        return;
      }
      if (!isRefresh && !project) setLoading(true);
      setError('');
      try {
        const [projRes, assignedRes] = await Promise.all([
          projectId != null ? fetchProjectByIdApi(token, projectId).catch(() => null) : Promise.resolve(null),
          fetchAssignedInspectionsApi(token, { inspector }).catch(() => null),
        ]);

        if (projRes) {
          setProject(projRes);
        }
        if (assignedRes) {
          if (!inspector && assignedRes.inspector) {
            setInspector(assignedRes.inspector);
          }
          const mapped = (assignedRes.jobs || [])
            .map((job, idx) => mapJobToShip(job, idx))
            .filter(Boolean);
          if (mapped.length > 0) {
            setShips(mapped);
          }
        }
      } catch (e) {
        setError(e.message || 'Could not load project vessels.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, projectId, inspector, setInspector, setShips, project]
  );

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Build the list of vessels added to this project, enriched with the inspector's
  // assigned inspection job (if any) for each vessel.
  const projectVessels = useMemo(() => {
    const shipByVesselId = new Map();
    (ships || []).forEach((s) => {
      if (s && s.id != null) {
        shipByVesselId.set(String(s.id), s);
      }
    });

    const out = [];
    const seenVesselIds = new Set();
    const rawVessels = Array.isArray(project?.vessels) ? project.vessels : [];
    const projImg = projectImageUrl(project?.imageUrl);

    rawVessels.forEach((v, idx) => {
      if (!v || v.id == null) return;
      const vid = String(v.id);
      if (seenVesselIds.has(vid)) return;
      seenVesselIds.add(vid);

      const matchedShip = shipByVesselId.get(vid);
      if (matchedShip) {
        out.push({
          ...matchedShip,
          projectId: project?.id != null ? String(project.id) : matchedShip.projectId,
          projectTitle: project?.title || matchedShip.projectTitle,
          projectImageUrl: projImg || matchedShip.projectImageUrl,
          image: projImg ? { uri: projImg } : matchedShip.image,
        });
      } else {
        const mappedVessel = mapVesselToShip(
          {
            ...v,
            imageUrl: v.imageUrl || project?.imageUrl || null,
          },
          idx
        );
        if (mappedVessel) {
          out.push({
            ...mappedVessel,
            projectId: project?.id != null ? String(project.id) : null,
            projectTitle: project?.title || null,
            projectImageUrl: projImg || null,
            image: projImg ? { uri: projImg } : mappedVessel.image,
          });
        }
      }
    });

    // Also include any assigned ships linked to this projectId or projectTitle
    (ships || []).forEach((s) => {
      if (!s || s.id == null) return;
      const vid = String(s.id);
      if (seenVesselIds.has(vid)) return;
      const sameId =
        projectId != null && s.projectId != null && String(s.projectId) === String(projectId);
      const sameTitle =
        project?.title &&
        s.projectTitle &&
        String(s.projectTitle).trim().toLowerCase() === String(project.title).trim().toLowerCase();
      if (sameId || sameTitle) {
        seenVesselIds.add(vid);
        out.push(s);
      }
    });

    return out;
  }, [project, projectId, ships]);

  function openVessel(ship) {
    if (!ship) return;
    setSelectedShip(ship);
    resetInspection();
    navigation.navigate('InspectionDetails');
  }

  const projectTitle = project?.title || initialProject?.title || 'Project Vessels';
  const projectDesc = project?.description || initialProject?.description || '';
  const projectStatus = (project?.status || initialProject?.status || 'active').replace(/_/g, ' ');
  const projStatusPill = statusPill(project?.status || initialProject?.status || 'active');
  const heroUri = projectImageUrl(project?.imageUrl || initialProject?.imageUrl);
  const startDate = formatDate(project?.targetStartDate);
  const endDate = formatDate(project?.targetEndDate);

  return (
    <SafeAreaView style={styles.safe} edges={['left', 'right']}>
      <AppBar
        title={projectTitle}
        subtitle={`${projectVessels.length} Vessel${projectVessels.length === 1 ? '' : 's'}`}
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(true);
            }}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <ConnectionBanner />

        {/* Project summary card */}
        <View style={styles.projectHeaderCard}>
          {heroUri ? (
            <Image source={{ uri: heroUri }} style={styles.projectBanner} resizeMode="cover" />
          ) : null}
          <View style={styles.projectHeaderBody}>
            <View style={styles.projectTitleRow}>
              <View style={styles.projectIconWrap}>
                <Feather name="folder" size={18} color={BLUE} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.projectTitle} numberOfLines={2}>
                  {projectTitle}
                </Text>
                <Text style={styles.projectCountText}>
                  {projectVessels.length} Associated Vessel{projectVessels.length === 1 ? '' : 's'}
                </Text>
              </View>
              <View style={[styles.statusBadge, { backgroundColor: projStatusPill.bg }]}>
                <Text style={[styles.statusBadgeText, { color: projStatusPill.fg }]}>
                  {projectStatus}
                </Text>
              </View>
            </View>

            {projectDesc ? (
              <Text style={styles.projectDesc} numberOfLines={3}>
                {projectDesc}
              </Text>
            ) : null}

            {startDate || endDate ? (
              <View style={styles.dateRow}>
                <Feather name="calendar" size={12} color={GRAY} />
                <Text style={styles.dateText}>
                  {[startDate ? `Start: ${startDate}` : null, endDate ? `Target: ${endDate}` : null]
                    .filter(Boolean)
                    .join('  •  ')}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text style={styles.sectionHeading}>
          Vessels in {projectTitle} ({projectVessels.length})
        </Text>

        {error ? (
          <View style={styles.errorBox}>
            <Feather name="alert-triangle" size={16} color="#E5484D" />
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={() => load()} accessibilityRole="button">
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {loading && !projectVessels.length ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={BLUE} />
            <Text style={styles.loadingText}>Loading vessels for this project…</Text>
          </View>
        ) : null}

        {!loading && !projectVessels.length ? (
          <View style={styles.emptyBox}>
            <Feather name="anchor" size={20} color={GRAY} />
            <Text style={styles.emptyText}>No vessels have been added to this project yet.</Text>
          </View>
        ) : null}

        {projectVessels.map((ship, idx) => {
          const pill = statusPill(ship.inspectionStatus || ship.status);
          const partBadges = Array.isArray(ship.assignedChecklists)
            ? ship.assignedChecklists
            : [];
          return (
            <TouchableOpacity
              key={ship.jobId || `${ship.id}-${idx}`}
              style={styles.vesselCard}
              onPress={() => openVessel(ship)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`Open vessel ${ship.name}`}
            >
              <Image
                source={ship.image || Images.ship1}
                style={styles.vesselThumb}
                resizeMode="cover"
              />
              <View style={styles.vesselBody}>
                <View style={styles.vesselTopRow}>
                  <Text style={styles.vesselName} numberOfLines={1}>
                    {ship.name}
                  </Text>
                  <View style={[styles.statusBadge, { backgroundColor: pill.bg }]}>
                    <Text style={[styles.statusBadgeText, { color: pill.fg }]}>
                      {ship.status || 'Assigned'}
                    </Text>
                  </View>
                </View>

                <Text style={styles.vesselMeta} numberOfLines={1}>
                  {[ship.imo, ship.type].filter(Boolean).join(' • ') || 'Vessel'}
                </Text>

                <View style={styles.vesselMetaRow}>
                  {ship.jobCode ? (
                    <View style={styles.metaItem}>
                      <Feather name="clipboard" size={11} color={BLUE} />
                      <Text style={[styles.metaItemText, { color: BLUE }]}>
                        Job {ship.jobCode}
                      </Text>
                    </View>
                  ) : null}
                  {ship.flag ? (
                    <View style={styles.metaItem}>
                      <Feather name="flag" size={11} color={GRAY} />
                      <Text style={styles.metaItemText}>{ship.flag}</Text>
                    </View>
                  ) : null}
                </View>

                {partBadges.length > 0 ? (
                  <View style={styles.partBadgeRow}>
                    {partBadges.map((pt) => (
                      <View key={pt.id || pt.partLabel} style={styles.partBadge}>
                        <Text style={styles.partBadgeText} numberOfLines={1}>
                          {pt.partLabel}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
              <Feather name="chevron-right" size={20} color="#B4BECD" />
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { padding: 16, paddingBottom: 40 },

  projectHeaderCard: {
    backgroundColor: CARD_BG,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#D6E2FF',
    overflow: 'hidden',
    marginBottom: 18,
  },
  projectBanner: {
    width: '100%',
    height: 150,
    backgroundColor: '#EAF2FF',
  },
  projectHeaderBody: {
    padding: 14,
  },
  projectTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  projectIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#E5F0FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  projectTitle: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 17,
    color: NAVY,
  },
  projectCountText: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 12,
    color: BLUE,
    marginTop: 2,
  },
  projectDesc: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 13,
    color: GRAY,
    marginTop: 10,
    lineHeight: 18,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  dateText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
    color: GRAY,
  },

  sectionHeading: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 16,
    color: NAVY,
    marginBottom: 10,
  },

  vesselCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 12,
    marginBottom: 10,
    elevation: 1,
    shadowColor: NAVY,
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  vesselThumb: {
    width: 60,
    height: 60,
    borderRadius: 12,
    backgroundColor: '#EAF2FF',
  },
  vesselBody: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  vesselTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  vesselName: {
    flex: 1,
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 15,
    color: NAVY,
  },
  vesselMeta: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    color: GRAY,
    marginTop: 2,
  },
  vesselMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 5,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaItemText: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 11.5,
    color: GRAY,
  },

  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  statusBadgeText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10.5,
    textTransform: 'capitalize',
  },

  partBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 6,
  },
  partBadge: {
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  partBadgeText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10,
    color: BLUE,
  },

  loadingBox: { alignItems: 'center', paddingVertical: 24 },
  loadingText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginTop: 8 },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F7F9FC',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 22,
    gap: 8,
  },
  emptyText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, textAlign: 'center' },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF5F5',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FFD9D9',
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  errorText: {
    flex: 1,
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12.5,
    color: '#B42318',
    marginHorizontal: 8,
  },
  retryBtn: {
    backgroundColor: '#E5484D',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  retryText: { fontFamily: FONT_FAMILY.bold, color: '#FFFFFF', fontSize: 12 },
});
