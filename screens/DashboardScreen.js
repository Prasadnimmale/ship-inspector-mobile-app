import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Image,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, MaterialIcons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AppStatusBar from '../components/AppStatusBar';
import ConnectionBanner from '../components/ConnectionBanner';
import { Images } from '../services/images';
import {
  fetchDashboardStatsApi,
  fetchDocumentsApi,
  fetchNotificationsApi,
  fetchProjectsApi,
  projectImageUrl,
  countUnreadNotifications,
  countDocumentsByGroup,
  mapJobToShip,
  DOC_GROUP,
} from '../services/api';
import { fetchAssignedInspectionsApi } from '../services/inspectionAccess';
import { useInspection } from '../services/InspectionContext';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#8A94A8';
const BLUE = '#1879D6';
const BORDER = '#E7EDF7';

// Layout constants (dp). Only the page gutter is fixed; everything else is
// derived from useWindowDimensions so the grid never overflows on small phones.
const H_PAD = 16;
const STAT_GAP = 8;
const ACTION_GAP = 10;

// Cards are bound to the real fields of GET /api/v1/dashboard/stats -> data.summary
const STATS = [
  { key: 'totalVessels', label: 'Total Vessels', icon: 'directions-boat', fg: '#1879D6', bg: '#EAF2FF' },
  { key: 'activeJobs', label: 'Active Jobs', icon: 'assignment', fg: '#E8930C', bg: '#FFF4E0' },
  { key: 'pendingReviews', label: 'Pending Reviews', icon: 'pending', fg: '#7C5CD6', bg: '#F3EEFF' },
  { key: 'overdueFindingsCount', label: 'Overdue Findings', icon: 'error', fg: '#E5484D', bg: '#FFEDED' },
];

// Document-verification summary. Each key is a DOC_GROUP, so a card's number is
// always exactly the length of the filtered list it opens. (Feather icon names;
// the stat cards above use MaterialIcons.)
const DOC_CARDS = [
  { key: DOC_GROUP.NEEDS, label: 'Pending Verification', icon: 'clock', fg: '#B26A00', bg: '#FFF1D6' },
  { key: DOC_GROUP.VERIFIED, label: 'Verified Documents', icon: 'check-circle', fg: '#16A34A', bg: '#E3F7E9' },
  { key: DOC_GROUP.REJECTED, label: 'Rejected Documents', icon: 'x-circle', fg: '#E5484D', bg: '#FFE3E3' },
  { key: DOC_GROUP.CORRECTION, label: 'Requires Correction', icon: 'alert-circle', fg: '#E8930C', bg: '#FFEFD6' },
];

// Status labels are derived from the backend's own workflowStage values.
function pillStyle(status) {
  switch (status) {
    case 'Completed':
      return { bg: '#E3F7E9', fg: '#16A34A' };
    case 'Inspection':
    case 'Pending':
      return { bg: '#FFF1D6', fg: '#E8930C' };
    case 'Documents':
    case 'Approval':
      return { bg: '#E8F0FE', fg: '#0B5CFF' };
    case 'Rectification':
    case 'Issues Found':
      return { bg: '#FFE3E3', fg: '#E5484D' };
    default:
      return { bg: '#EEF1F6', fg: '#5B6B85' };
  }
}

export default function DashboardScreen({ navigation }) {
  const {
    token, inspector, setInspector, ships, setShips, setSelectedShip, resetInspection, signOut,
  } = useInspection();
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState(null);
  const [projects, setProjects] = useState([]);
  const [liveDocCounts, setLiveDocCounts] = useState(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [error, setError] = useState('');
  const { width } = useWindowDimensions();
  const inspectorRef = useRef(inspector);
  inspectorRef.current = inspector;

  // Document counts, taken from the same GET /documents/list rows the list
  // screen shows, so a card's number always equals the list it opens.
  const docCounts = liveDocCounts;

  // ---- Responsive measurements -------------------------------------------------
  const contentW = width - H_PAD * 2;
  // Official SHIP logo in Dashboard header: 1:1 square aspect ratio, never cropped or stretched.
  const logoSize = Math.min(48, Math.max(40, Math.round(width * 0.12)));

  // 4 stats in a row on normal phones, 2x2 on very narrow screens (e.g. 320dp
  // Android) so labels never clip or overflow horizontally.
  const statCols = width < 375 ? 2 : 4;
  const statW = Math.floor((contentW - STAT_GAP * (statCols - 1)) / statCols);

  // Action cards: 2 columns on phones, 3 once the screen is wide enough.
  const actionCols = width >= 560 ? 3 : 2;
  const actionW = Math.floor((contentW - ACTION_GAP * (actionCols - 1)) / actionCols);

  // Hero banner: the supplied banner image already contains the artwork, so it
  // is shown at its own aspect ratio (never cropped or stretched) — ship on the
  // right, text baked in on the left. The asset is 911x233. Kept dynamic via
  // resolveAssetSource so a swapped asset still fits perfectly.
  const heroSource = Image.resolveAssetSource(Images.heroDashboard);
  const heroRatio = heroSource && heroSource.width ? heroSource.height / heroSource.width : 0.256;
  const heroH = Math.round(contentW * heroRatio);

  // Load the dashboard from the backend. No mock fallback: if the API fails the
  // screen says so instead of presenting sample data as server data.
  //
  // "Recent Inspections" and every shortcut that opens a checklist use the
  // inspector's active assignments, not GET /vessels or GET /jobs. Those two
  // general listings are not scoped to the caller and could open another
  // inspector's job.
  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const docsPromise = fetchDocumentsApi(token).catch(() => null);
      const [statsRes, assignedRes, projectsRes, docsRes, notifsRes] = await Promise.all([
        fetchDashboardStatsApi(token).catch(() => null),
        fetchAssignedInspectionsApi(token, { inspector: inspectorRef.current }).catch((err) => ({
          __error: err,
        })),
        fetchProjectsApi(token).catch(() => []),
        docsPromise,
        docsPromise.then((docs) =>
          fetchNotificationsApi(token, {
            prefetchedDocs: Array.isArray(docs) ? docs : undefined,
          }).catch(() => [])
        ),
      ]);

      let mappedShips = [];
      if (assignedRes && !assignedRes.__error) {
        if (!inspectorRef.current && assignedRes.inspector) {
          setInspector(assignedRes.inspector);
        }
        mappedShips = (assignedRes.jobs || [])
          .map((job, index) => mapJobToShip(job, index))
          .filter(Boolean);
        setShips(mappedShips);
      } else {
        setShips([]);
        if (assignedRes && assignedRes.__error) {
          setError(
            assignedRes.__error.message || 'Could not confirm your assigned inspections.'
          );
        }
      }

      // Build unified project list from GET /api/v1/projects + any projects embedded on assigned jobs
      const projectMap = new Map();
      (Array.isArray(projectsRes) ? projectsRes : []).forEach((p) => {
        if (!p || p.id == null) return;
        projectMap.set(String(p.id), {
          ...p,
          vessels: Array.isArray(p.vessels) ? p.vessels : [],
        });
      });
      mappedShips.forEach((s) => {
        if (!s || (!s.projectId && !s.projectTitle)) return;
        const pKey = s.projectId != null ? String(s.projectId) : `title:${s.projectTitle}`;
        if (!projectMap.has(pKey)) {
          projectMap.set(pKey, {
            id: s.projectId,
            title: s.projectTitle || 'Assigned Project',
            description: s.projectDescription || '',
            status: s.projectStatus || 'active',
            imageUrl: s.projectImageUrl || s.attachmentImageUrl || null,
            vessels: [{ id: s.id, name: s.name, imoNumber: s.imo, vesselType: s.type, flagState: s.flag }],
          });
        } else {
          const existing = projectMap.get(pKey);
          const hasVessel = (existing.vessels || []).some((v) => String(v.id) === String(s.id));
          if (!hasVessel && s.id != null) {
            existing.vessels = [
              ...(existing.vessels || []),
              { id: s.id, name: s.name, imoNumber: s.imo, vesselType: s.type, flagState: s.flag },
            ];
          }
        }
      });
      setProjects(Array.from(projectMap.values()));

      const computedDocCounts = countDocumentsByGroup(
        Array.isArray(docsRes) ? docsRes : []
      );
      setLiveDocCounts(computedDocCounts);

      const rawSummary = (statsRes && statsRes.summary) || {};
      const vesselIds = new Set();
      mappedShips.forEach((s) => {
        if (s && s.id != null) vesselIds.add(String(s.id));
      });
      if (Array.isArray(docsRes)) {
        docsRes.forEach((d) => {
          if (d && d.vesselId != null) vesselIds.add(String(d.vesselId));
        });
      }

      setStats({
        totalVessels:
          rawSummary.totalVessels != null ? rawSummary.totalVessels : vesselIds.size,
        activeJobs:
          rawSummary.activeJobs != null ? rawSummary.activeJobs : mappedShips.length,
        pendingReviews:
          rawSummary.pendingReviews != null
            ? rawSummary.pendingReviews
            : computedDocCounts[DOC_GROUP.NEEDS] ?? 0,
        overdueFindingsCount:
          rawSummary.overdueFindingsCount != null ? rawSummary.overdueFindingsCount : 0,
      });

      setUnreadNotifications(countUnreadNotifications(notifsRes));
    } catch (e) {
      setShips([]);
      setError(e.message || 'Could not load dashboard information.');
    } finally {
      setHasLoadedOnce(true);
      setLoading(false);
    }
  }, [token, setInspector, setShips]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  function actionableShip() {
    return ships.find((s) => s.openJob) || ships[0] || null;
  }

  function openShip(ship) {
    if (!ship) return;
    setSelectedShip(ship);
    resetInspection();
    navigation.navigate('InspectionDetails');
  }

  async function logout() {
    await signOut();
    navigation.replace('Login');
  }

  function confirmLogout() {
    Alert.alert(
      'Log out',
      'Are you sure you want to log out of SHIP?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log Out', style: 'destructive', onPress: logout },
      ],
      { cancelable: true }
    );
  }

  // Six action cards. Photographs are the real local assets bundled with the app
  // (services/images.js) — no remote URLs, no SVG.
  const ACTIONS = [
    { label: 'New Inspection', icon: 'clipboard', color: '#1879D6', image: Images.ship1, run: () => openShip(actionableShip()) },
    { label: 'My Inspections', icon: 'anchor', color: '#7C5CD6', image: Images.ship3, run: () => navigation.navigate('Categories') },
    { label: 'Reports', icon: 'file-text', color: '#16A34A', image: Images.certificate, run: () => navigation.navigate('Status') },
    {
      label: 'Checklist',
      icon: 'clipboard',
      color: '#E8930C',
      image: Images.lifejacket,
      run: () => {
        // The checklist belongs to a job, so the job id is required. The items
        // themselves come from the server (GET /mobile/inspector/jobs/{id}/checklist).
        const s = actionableShip();
        if (!s || !s.jobId) return;
        setSelectedShip(s);
        resetInspection();
        navigation.navigate('SectionChecklist', { jobId: s.jobId });
      },
    },
    { label: 'Settings', icon: 'settings', color: '#1879D6', image: Images.port, run: () => navigation.navigate('Profile') },
    { label: 'Logout', icon: 'log-out', color: '#E5484D', image: Images.ship2, run: confirmLogout },
  ];

  // Only jobs confirmed by the assignment API (mapped in services/api.js).
  const recent = ships;

  if (!hasLoadedOnce && loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
        <AppStatusBar style="dark" />
        <View style={styles.initialLoadingWrap}>
          <ActivityIndicator size="large" color={BLUE} />
          <Text style={styles.initialLoadingTitle}>Loading…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppStatusBar style="dark" />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Official SHIP Dashboard Brand Header */}
        <View style={styles.brandHeader}>
          <View style={styles.brandLeft}>
            <View style={styles.brandLogoFrame}>
              <Image
                source={Images.shipLogo}
                style={[styles.brandLogo, { width: logoSize, height: logoSize }]}
                resizeMode="contain"
                accessibilityLabel="SHIP official logo"
              />
            </View>
            <View style={styles.brandTextWrap}>
              <Text style={styles.brandName} numberOfLines={1}>SHIP</Text>
              <Text style={styles.brandTag} numberOfLines={1}>Ship Inspection Platform</Text>
            </View>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.profileBtn}
              onPress={() => navigation.navigate('Notifications')}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={
                unreadNotifications > 0
                  ? `Open notifications, ${unreadNotifications} unread`
                  : 'Open notifications'
              }
            >
              <Feather name="bell" size={20} color={BLUE} />
              {unreadNotifications > 0 ? (
                <View style={styles.notifyBadge}>
                  <Text style={styles.notifyBadgeText} numberOfLines={1}>
                    {unreadNotifications > 99 ? '99+' : String(unreadNotifications)}
                  </Text>
                </View>
              ) : null}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.profileBtn}
              onPress={() => navigation.navigate('Profile')}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Open inspector profile"
            >
              <Feather name="user" size={20} color={BLUE} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Connection error — shown only while the backend is unreachable */}
        <ConnectionBanner />

        {/* Hero banner — supplied banner artwork (ship on the right, text on the left) */}
        <View style={[styles.hero, { height: heroH }]}>
          <Image source={Images.heroDashboard} style={styles.heroImg} resizeMode="cover" />
        </View>

        {/* Inspection statistics — values come from /api/v1/dashboard/stats */}
        <View style={styles.statsWrap}>
          {STATS.map((s) => (
            <View key={s.key} style={[styles.stat, { width: statW, backgroundColor: s.bg }]}>
              <View style={styles.statIcon}>
                <MaterialIcons name={s.icon} size={17} color={s.fg} />
              </View>
              <Text style={styles.statNum}>
                {stats && stats[s.key] != null ? String(stats[s.key]) : '–'}
              </Text>
              <Text style={styles.statLabel} numberOfLines={2}>{s.label}</Text>
            </View>
          ))}
        </View>

        {/* Backend error, surfaced instead of silently showing stale data */}
        {error ? (
          <View style={styles.errorBox}>
            <Feather name="alert-triangle" size={16} color="#E5484D" />
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={load}
              accessibilityRole="button"
              accessibilityLabel="Retry loading dashboard"
            >
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Document verification summary — counts come from the real
            GET /api/v1/documents/list rows, grouped exactly like the list
            screen's filter chips. */}
        <View style={styles.recentHead}>
          <Text style={styles.recentTitle}>Document Verification</Text>
          <TouchableOpacity
            style={styles.viewAll}
            onPress={() => navigation.navigate('DocumentVerification', { group: DOC_GROUP.ALL })}
            accessibilityRole="button"
            accessibilityLabel="View all documents"
          >
            <Text style={styles.viewAllText}>View All</Text>
            <Feather name="chevron-right" size={16} color={BLUE} />
          </TouchableOpacity>
        </View>

        <View style={styles.statsWrap}>
          {DOC_CARDS.map((c) => (
            <TouchableOpacity
              key={c.key}
              style={[styles.stat, { width: statW, backgroundColor: c.bg }]}
              onPress={() => navigation.navigate('DocumentVerification', { group: c.key })}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`${c.label}: ${docCounts ? docCounts[c.key] : 'loading'}`}
            >
              <View style={styles.statIcon}>
                <Feather name={c.icon} size={17} color={c.fg} />
              </View>
              <Text style={styles.statNum}>{docCounts ? String(docCounts[c.key] ?? 0) : '–'}</Text>
              <Text style={styles.statLabel} numberOfLines={2}>{c.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Dashboard actions */}
        <View style={styles.grid}>
          {ACTIONS.map((a) => (
            <TouchableOpacity
              key={a.label}
              style={[styles.action, { width: actionW }]}
              onPress={a.run}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={a.label}
            >
              <Image source={a.image} style={styles.actionImg} resizeMode="cover" />
              <View style={styles.actionOverlay} />
              <View style={styles.actionContent}>
                <View style={[styles.actionIcon, { backgroundColor: a.color }]}>
                  <Feather name={a.icon} size={16} color="#fff" />
                </View>
                <View style={styles.actionBottom}>
                  <Text style={styles.actionLabel} numberOfLines={2}>{a.label}</Text>
                  <View style={styles.actionArrow}>
                    <Feather name="arrow-right" size={14} color="#fff" />
                  </View>
                </View>
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {/* My Projects — tap any project to view the vessels added under that project */}
        <View style={styles.recentHead}>
          <Text style={styles.recentTitle}>My Projects</Text>
          <Text style={styles.projectCountBadge}>
            {projects.length} {projects.length === 1 ? 'Project' : 'Projects'}
          </Text>
        </View>

        {loading && !projects.length ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={BLUE} />
            <Text style={styles.loadingText}>Loading projects…</Text>
          </View>
        ) : null}

        {!loading && !projects.length ? (
          <View style={styles.emptyBox}>
            <Feather name="folder" size={18} color={GRAY} />
            <Text style={styles.emptyText}>No projects assigned yet.</Text>
          </View>
        ) : null}

        {projects.map((proj, pIdx) => {
          const projThumbUri = projectImageUrl(proj.imageUrl);
          const projVessels = Array.isArray(proj.vessels) ? proj.vessels : [];
          const vesselNames = projVessels
            .map((v) => v && v.name)
            .filter(Boolean)
            .join(', ');
          const projStatus = (proj.status || 'active').replace(/_/g, ' ');
          return (
            <TouchableOpacity
              key={proj.id != null ? `proj-${proj.id}` : `proj-idx-${pIdx}`}
              style={styles.projectCard}
              onPress={() =>
                navigation.navigate('ProjectVessels', {
                  projectId: proj.id,
                  project: proj,
                })
              }
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`Open project ${proj.title}`}
            >
              {projThumbUri ? (
                <Image
                  source={{ uri: projThumbUri }}
                  style={styles.projectThumb}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.projectIconBox}>
                  <Feather name="folder" size={22} color={BLUE} />
                </View>
              )}
              <View style={styles.recentInfo}>
                <View style={styles.recentTopRow}>
                  <Text style={styles.recentName} numberOfLines={1}>
                    {proj.title || 'Untitled Project'}
                  </Text>
                  <View style={[styles.pill, { backgroundColor: '#E8F0FE' }]}>
                    <Text style={[styles.pillText, { color: BLUE, textTransform: 'capitalize' }]}>
                      {projStatus}
                    </Text>
                  </View>
                </View>
                <View style={styles.metaRow}>
                  <Feather name="anchor" size={11} color={BLUE} />
                  <Text style={[styles.recentMeta, { color: BLUE, fontFamily: FONT_FAMILY.semiBold }]} numberOfLines={1}>
                    {projVessels.length} Vessel{projVessels.length === 1 ? '' : 's'}
                    {vesselNames ? ` · ${vesselNames}` : ''}
                  </Text>
                </View>
                {proj.description ? (
                  <Text style={styles.projectSubDesc} numberOfLines={1}>
                    {proj.description}
                  </Text>
                ) : null}
              </View>
              <Feather name="chevron-right" size={18} color={GRAY} />
            </TouchableOpacity>
          );
        })}

        {/* Recent inspections */}
        <View style={[styles.recentHead, { marginTop: 14 }]}>
          <Text style={styles.recentTitle}>Recent Inspections</Text>
          <TouchableOpacity
            style={styles.viewAll}
            onPress={() => navigation.navigate('Categories')}
            accessibilityRole="button"
            accessibilityLabel="View all inspections"
          >
            <Text style={styles.viewAllText}>View All</Text>
            <Feather name="chevron-right" size={16} color={BLUE} />
          </TouchableOpacity>
        </View>

        {loading && !recent.length ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={BLUE} />
            <Text style={styles.loadingText}>Loading assigned inspections…</Text>
          </View>
        ) : null}

        {!loading && !error && !recent.length ? (
          <View style={styles.emptyBox}>
            <Feather name="inbox" size={18} color={GRAY} />
            <Text style={styles.emptyText}>No inspections are assigned to you yet.</Text>
          </View>
        ) : null}

        {recent.map((ship) => {
          const pill = pillStyle(ship.status);
          const partBadges = Array.isArray(ship.assignedChecklists)
            ? ship.assignedChecklists
            : [];
          return (
            <TouchableOpacity
              key={ship.jobId || ship.id}
              style={styles.recentCard}
              onPress={() => openShip(ship)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`Open inspection for ${ship.name}`}
            >
              <Image source={ship.image || Images.ship1} style={styles.recentThumb} resizeMode="cover" />
              <View style={styles.recentInfo}>
                <View style={styles.recentTopRow}>
                  <Text style={styles.recentName} numberOfLines={1}>{ship.name}</Text>
                  <View style={[styles.pill, { backgroundColor: pill.bg }]}>
                    <Text style={[styles.pillText, { color: pill.fg }]}>{ship.status}</Text>
                  </View>
                </View>
                <View style={styles.metaRow}>
                  <Feather name="calendar" size={11} color={GRAY} />
                  <Text style={styles.recentMeta} numberOfLines={1}>{ship.date || 'Assigned'}</Text>
                </View>
                <View style={styles.metaRow}>
                  <Feather name="map-pin" size={11} color={GRAY} />
                  <Text style={styles.recentMeta} numberOfLines={1}>{ship.location || ship.port}</Text>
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
              <Feather name="chevron-right" size={18} color={GRAY} />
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
  content: { paddingHorizontal: H_PAD, paddingTop: 12, paddingBottom: 96 },

  // Official SHIP Dashboard Brand Header
  brandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  brandLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  brandLogoFrame: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE8FA',
    padding: 3,
    marginRight: 10,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 1,
    shadowColor: '#12233F',
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  brandLogo: {
    borderRadius: 8,
  },
  brandTextWrap: {
    flex: 1,
    justifyContent: 'center',
  },
  brandName: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 22,
    color: BLUE,
    letterSpacing: 0.4,
    lineHeight: 26,
  },
  brandTag: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
    color: GRAY,
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  profileBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifyBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  notifyBadgeText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 9.5,
    color: '#FFFFFF',
  },

  // Hero
  hero: {
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#E9F2FE',
    borderWidth: 1,
    borderColor: '#DCE9FF',
    marginBottom: 16,
  },
  heroImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },

  // Stats
  statsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: STAT_GAP, marginBottom: 18 },
  stat: { borderRadius: 14, padding: 9 },
  statIcon: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.75)',
    alignItems: 'center', justifyContent: 'center',
  },
  statNum: { fontFamily: FONT_FAMILY.extraBold, fontSize: 19, color: NAVY, marginTop: 6 },
  statLabel: { fontFamily: FONT_FAMILY.medium, fontSize: 10, color: '#3B4A63', marginTop: 1, lineHeight: 13, minHeight: 26 },

  // Actions
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: ACTION_GAP, marginBottom: 18 },
  action: { height: 112, borderRadius: 16, overflow: 'hidden', backgroundColor: '#0B2A5B' },
  actionImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },
  actionOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(8,26,56,0.5)' },
  actionContent: { flex: 1, padding: 10, justifyContent: 'space-between' },
  actionIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  actionBottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  actionLabel: { flex: 1, fontFamily: FONT_FAMILY.bold, color: '#FFFFFF', fontSize: 12.5, lineHeight: 16, marginRight: 6 },
  actionArrow: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center', justifyContent: 'center',
  },

  // Recent
  recentHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  recentTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 17, color: BLUE },
  projectCountBadge: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
    color: BLUE,
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  projectCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7FAFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D6E4FF',
    padding: 11,
    marginVertical: 5,
  },
  projectThumb: {
    width: 54,
    height: 54,
    borderRadius: 10,
    backgroundColor: '#EAF2FF',
  },
  projectIconBox: {
    width: 54,
    height: 54,
    borderRadius: 10,
    backgroundColor: '#E5F0FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  projectSubDesc: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 11.5,
    color: GRAY,
    marginTop: 3,
  },
  viewAll: { flexDirection: 'row', alignItems: 'center' },
  viewAllText: { fontFamily: FONT_FAMILY.bold, fontSize: 13.5, color: BLUE },
  recentCard: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#fff', borderRadius: 14,
    borderWidth: 1, borderColor: BORDER,
    padding: 10, marginVertical: 5,
  },
  recentThumb: { width: 54, height: 54, borderRadius: 10, backgroundColor: '#EAF2FF' },
  recentInfo: { flex: 1, marginLeft: 10, marginRight: 8 },
  recentTopRow: { flexDirection: 'row', alignItems: 'center' },
  recentName: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 15, color: NAVY, marginRight: 6 },
  pill: { borderRadius: 16, paddingHorizontal: 9, paddingVertical: 3 },
  pillText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  metaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  recentMeta: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY, marginLeft: 5, flexShrink: 1 },
  partBadgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 6 },
  partBadge: {
    backgroundColor: '#EAF2FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  partBadgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 10, color: BLUE },

  // Loading / error / empty states
  initialLoadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    backgroundColor: '#FFFFFF',
  },
  initialLoadingTitle: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 18,
    color: NAVY,
    marginTop: 14,
    textAlign: 'center',
  },
  initialLoadingSub: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 13,
    color: GRAY,
    marginTop: 6,
    textAlign: 'center',
    lineHeight: 19,
  },
  loadingBox: { alignItems: 'center', paddingVertical: 18 },
  loadingText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginTop: 8 },
  errorBox: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FFF5F5', borderRadius: 12,
    borderWidth: 1, borderColor: '#FFD9D9',
    paddingHorizontal: 12, paddingVertical: 10, marginBottom: 14,
  },
  errorText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: '#B42318', marginHorizontal: 8, lineHeight: 17 },
  retryBtn: { backgroundColor: '#E5484D', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  retryText: { fontFamily: FONT_FAMILY.bold, color: '#fff', fontSize: 12 },
  emptyBox: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#F7F9FC', borderRadius: 12,
    borderWidth: 1, borderColor: BORDER,
    paddingHorizontal: 12, paddingVertical: 18, marginVertical: 4,
  },
  emptyText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, marginLeft: 8 },
});
