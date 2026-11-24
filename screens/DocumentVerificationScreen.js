import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  ScrollView,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import ConnectionBanner from '../components/ConnectionBanner';
import {
  fetchDocumentsApi,
  downloadDocumentFileApi,
  documentListSignature,
  isPdfDocument,
  formatDate,
  formatFileSize,
  extensionOf,
  humanizeLabel,
  docStatusMeta,
  docGroupOf,
  countDocumentsByGroup,
  isDocumentVerifier,
  DOC_GROUP,
  DOC_GROUP_LABEL,
} from '../services/api';
import { getCachedPageCount, setCachedPageCount, countPdfPages } from '../services/pdfPages';
import { useInspection } from '../services/InspectionContext';
import { useAutoSync } from '../services/useAutoSync';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';
const CARD_BG = '#F7F9FF';

// Feather icon per documentType (the backend enum).
const TYPE_ICON = {
  registry_certificate: 'file-text',
  class_certificate: 'award',
  safety_equipment_certificate: 'shield',
  iopp_certificate: 'droplet',
  ism_smc: 'clipboard',
  crew_manifest: 'users',
  load_line_certificate: 'bar-chart-2',
  insurance_p_and_i: 'umbrella',
  other: 'file',
};

const GROUP_ORDER = [DOC_GROUP.ALL, DOC_GROUP.NEEDS, DOC_GROUP.VERIFIED, DOC_GROUP.REJECTED, DOC_GROUP.CORRECTION];

function Chip({ label, count, active, onPress }) {
  return (
    <TouchableOpacity
      style={[styles.chip, active && styles.chipActive]}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      accessibilityLabel={count != null ? `${label}, ${count} documents` : label}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
        {label}
      </Text>
      {count != null ? (
        <View style={[styles.chipCount, active && styles.chipCountActive]}>
          <Text style={[styles.chipCountText, active && styles.chipCountTextActive]}>{count}</Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

function fileLine(d, pages) {
  const ext = d.fileName ? extensionOf(d.fileName) : '';
  const kind = d.fileKind ? String(d.fileKind).toUpperCase() : ext ? ext.toUpperCase() : (d.mimeType || 'FILE');
  const known = d.pageCount || pages;
  const pagesText = known ? `${known} page${known === 1 ? '' : 's'}` : null;
  const size = d.fileSize ? formatFileSize(d.fileSize) : null;
  return [kind, pagesText, size].filter(Boolean).join(' · ');
}

export default function DocumentVerificationScreen({ navigation, route }) {
  const { token, inspector, checkBackend, jobDocsByJobId, syncJobDocuments } = useInspection();
  const canVerify = isDocumentVerifier(inspector);

  const paramVesselId = route?.params?.vesselId != null ? route.params.vesselId : null;
  const paramJobId = route?.params?.jobId != null ? route.params.jobId : null;
  const cachedJobDocs =
    paramJobId != null && jobDocsByJobId && Array.isArray(jobDocsByJobId[String(paramJobId)])
      ? jobDocsByJobId[String(paramJobId)]
      : null;

  const [liveDocs, setLiveDocs] = useState(() => cachedJobDocs || []);
  const [loading, setLoading] = useState(() => !(cachedJobDocs && cachedJobDocs.length));
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');

  const [query, setQuery] = useState('');
  const [group, setGroup] = useState(route?.params?.group || DOC_GROUP.ALL);
  const [ship, setShip] = useState(null);
  const [type, setType] = useState(null);

  const [pageTick, setPageTick] = useState(0);
  const aliveRef = useRef(true);
  const docsRef = useRef(liveDocs);
  docsRef.current = liveDocs;

  useEffect(() => {
    if (!cachedJobDocs) return;
    if (documentListSignature(docsRef.current) !== documentListSignature(cachedJobDocs)) {
      setLiveDocs(cachedJobDocs);
      setLoading(false);
    }
  }, [cachedJobDocs]);

  const docs = liveDocs;

  const load = useCallback(
    async ({ isBackgroundPoll = false } = {}) => {
      if (!token) {
        setLoading(false);
        return;
      }
      if (!isBackgroundPoll && docsRef.current.length === 0) {
        setLoading(true);
      } else {
        setSyncing(true);
      }
      if (!isBackgroundPoll) setError('');
      try {
        let nextDocs = [];
        if (syncJobDocuments) {
          const result = await syncJobDocuments(paramJobId, paramVesselId);
          nextDocs = result && Array.isArray(result.docs) ? result.docs : [];
        } else if (paramJobId != null) {
          nextDocs = await fetchDocumentsApi(token, { vesselId: paramVesselId, jobId: paramJobId });
        } else {
          nextDocs = await fetchDocumentsApi(token, { vesselId: paramVesselId });
        }
        if (
          docsRef.current.length === 0 ||
          documentListSignature(docsRef.current) !== documentListSignature(nextDocs)
        ) {
          setLiveDocs(nextDocs);
        }
        setError('');
      } catch (e) {
        if (!isBackgroundPoll || docsRef.current.length === 0) {
          setError(e.message || 'Could not load documents.');
        }
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [token, paramVesselId, paramJobId, syncJobDocuments]
  );

  useAutoSync(load, { intervalMs: 3000, enabled: Boolean(token) });

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (route?.params?.group) setGroup(route.params.group);
  }, [route?.params?.group]);

  const counts = useMemo(() => countDocumentsByGroup(docs), [docs]);
  const shipOptions = useMemo(
    () => Array.from(new Set(docs.map((d) => d.vesselName).filter(Boolean))).sort(),
    [docs]
  );
  const typeOptions = useMemo(
    () => Array.from(new Set(docs.map((d) => d.documentTypeLabel).filter(Boolean))).sort(),
    [docs]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) => {
      if (group !== DOC_GROUP.ALL && docGroupOf(d.statusLabel) !== group) return false;
      if (ship && d.vesselName !== ship) return false;
      if (type && d.documentTypeLabel !== type) return false;
      if (q) {
        const hay = [d.title, d.vesselName, d.documentTypeLabel, d.fileName, d.imo, d.jobCode]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [docs, group, ship, type, query]);

  const filtersActive = !!ship || !!type || !!query.trim() || group !== DOC_GROUP.ALL;

  useEffect(() => {
    if (!token || !docs.length) return undefined;
    let cancelled = false;

    (async () => {
      for (const d of docs) {
        if (cancelled || !aliveRef.current) return;
        if (!isPdfDocument(d)) continue;
        if (getCachedPageCount(d) !== undefined) continue;
        try {
          const file = await downloadDocumentFileApi(token, d);
          const res = await countPdfPages(file.uri);
          if (cancelled || !aliveRef.current) return;
          if (res.ok) {
            setCachedPageCount(d, res.pages);
            setPageTick((n) => n + 1);
          }
        } catch {
          // silently skipped
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [docs, token]);

  const vesselSummary = useMemo(() => {
    if (!visible.length) return null;
    const vessels = new Map();
    let pending = 0;
    for (const d of visible) {
      const key = d.vesselId != null ? `id:${d.vesselId}` : `name:${d.vesselName}`;
      if (!vessels.has(key)) {
        vessels.set(key, {
          name: d.vesselName,
          imo: d.imo,
          type: d.vesselType,
          flag: d.flag,
          jobCode: d.jobCode,
        });
      } else if (!vessels.get(key).jobCode && d.jobCode) {
        vessels.get(key).jobCode = d.jobCode;
      }
      if (docGroupOf(d.statusLabel) === DOC_GROUP.NEEDS) pending += 1;
    }
    return {
      count: vessels.size,
      single: vessels.size === 1 ? Array.from(vessels.values())[0] : null,
      total: visible.length,
      pending,
    };
  }, [visible]);

  function clearFilters() {
    setQuery('');
    setGroup(DOC_GROUP.ALL);
    setShip(null);
    setType(null);
  }

  function openDocument(d) {
    navigation.navigate('DocumentReview', {
      documentId: d.id,
      ...(paramJobId != null ? { jobId: paramJobId } : {}),
      ...(d.vesselId != null ? { vesselId: d.vesselId } : {}),
    });
  }

  function renderCard({ item: d }) {
    const meta = docStatusMeta(d.status);
    const icon = TYPE_ICON[d.documentType] || 'file';
    const kind = fileLine(d, getCachedPageCount(d));
    return (
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.85}
        onPress={() => openDocument(d)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${d.title}, ${d.statusLabel}${kind ? `, ${kind}` : ''}`}
      >
        <View style={styles.cardIcon}>
          <Feather name={icon} size={20} color={BLUE} />
        </View>

        <View style={styles.cardBody}>
          <View style={styles.titleRow}>
            <Text style={styles.cardTitle} numberOfLines={2}>{d.title}</Text>
          </View>

          <View style={styles.metaRow}>
            <Feather name="anchor" size={11} color={GRAY} />
            <Text style={styles.metaText} numberOfLines={1}>{d.vesselName}</Text>
          </View>

          <View style={styles.metaRow}>
            <Feather name="tag" size={11} color={GRAY} />
            <Text style={styles.metaText} numberOfLines={1}>{d.documentTypeLabel}</Text>
          </View>

          {kind ? (
            <View style={styles.metaRow}>
              <Feather name="paperclip" size={11} color={GRAY} />
              <Text style={styles.metaText} numberOfLines={1}>{kind}</Text>
            </View>
          ) : null}

          <View style={styles.metaRow}>
            <Feather name="upload-cloud" size={11} color={GRAY} />
            <Text style={styles.metaText} numberOfLines={1}>
              {formatDate(d.uploadedAt) || 'Date not recorded'}
              {d.versionNumber ? ` · v${d.versionNumber}` : ''}
              {d.isExpired ? ' · expired' : d.isDueSoon ? ' · expiring soon' : ''}
            </Text>
          </View>
        </View>

        <View style={styles.cardRight}>
          <View style={[styles.badge, { backgroundColor: meta.bg }]}>
            <Feather name={meta.icon} size={11} color={meta.fg} />
            <Text style={[styles.badgeText, { color: meta.fg }]} numberOfLines={1}>{d.statusLabel}</Text>
          </View>
          <Feather name="chevron-right" size={18} color={GRAY} style={{ marginTop: 8 }} />
        </View>
      </TouchableOpacity>
    );
  }

  const listHeader = (
    <View>
      <ConnectionBanner />

      {vesselSummary ? (
        <View style={styles.vesselCard}>
          <View style={styles.vesselIcon}>
            <Feather name="anchor" size={19} color="#FFFFFF" />
          </View>
          <View style={styles.vesselBody}>
            <Text style={styles.vesselName} numberOfLines={1}>
              {vesselSummary.single ? vesselSummary.single.name : `${vesselSummary.count} vessels`}
            </Text>
            <Text style={styles.vesselMeta} numberOfLines={2}>
              {vesselSummary.single
                ? [vesselSummary.single.imo,
                   vesselSummary.single.type,
                   vesselSummary.single.flag ? humanizeLabel(vesselSummary.single.flag) : '']
                    .filter(Boolean)
                    .join(' · ') || 'Vessel details not recorded on this document'
                : 'Documents across several vessels — filter by ship below'}
            </Text>
            <Text style={styles.vesselMeta} numberOfLines={1}>
              {vesselSummary.single && vesselSummary.single.jobCode ? `Job ${vesselSummary.single.jobCode} · ` : ''}
              {vesselSummary.total} document{vesselSummary.total === 1 ? '' : 's'}
              {vesselSummary.pending ? ` · ${vesselSummary.pending} awaiting verification` : ''}
            </Text>
          </View>
        </View>
      ) : null}

      <View style={styles.search}>
        <Feather name="search" size={16} color={GRAY} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Search document, ship, type…"
          placeholderTextColor="#9AA6BC"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search documents"
        />
        {query ? (
          <TouchableOpacity onPress={() => setQuery('')} accessibilityLabel="Clear search">
            <Feather name="x" size={16} color={GRAY} />
          </TouchableOpacity>
        ) : null}
      </View>

      <Text style={styles.filterLabel}>Status</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {GROUP_ORDER.map((g) => (
          <Chip
            key={g}
            label={DOC_GROUP_LABEL[g]}
            count={counts[g]}
            active={group === g}
            onPress={() => setGroup(g)}
          />
        ))}
      </ScrollView>

      {shipOptions.length > 1 ? (
        <>
          <Text style={styles.filterLabel}>Ship</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <Chip label="All ships" active={!ship} onPress={() => setShip(null)} />
            {shipOptions.map((s) => (
              <Chip key={s} label={s} active={ship === s} onPress={() => setShip(s)} />
            ))}
          </ScrollView>
        </>
      ) : null}

      {typeOptions.length > 1 ? (
        <>
          <Text style={styles.filterLabel}>Document type</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            <Chip label="All types" active={!type} onPress={() => setType(null)} />
            {typeOptions.map((t) => (
              <Chip key={t} label={t} active={type === t} onPress={() => setType(t)} />
            ))}
          </ScrollView>
        </>
      ) : null}

      <View style={styles.resultRow}>
        <View style={styles.resultLeft}>
          <Text style={styles.resultText}>
            {visible.length} {visible.length === 1 ? 'document' : 'documents'}
          </Text>
          {syncing && !refreshing ? (
            <View style={styles.syncPill}>
              <ActivityIndicator size="small" color={BLUE} style={styles.syncSpinner} />
              <Text style={styles.syncPillText}>Syncing…</Text>
            </View>
          ) : null}
        </View>
        {filtersActive ? (
          <TouchableOpacity onPress={clearFilters} accessibilityRole="button" accessibilityLabel="Clear all filters">
            <Text style={styles.clearText}>Clear filters</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <AppBar title="Document Verification" onBack={() => navigation.goBack()} />

      {!canVerify ? (
        <View style={styles.notice}>
          <Feather name="lock" size={14} color="#B26A00" />
          <Text style={styles.noticeText}>
            You are signed in as {inspector?.role || 'an unknown role'}, which is not authorised to verify
            documents (needs the Inspector role or the documents:verify permission) — this list is read-only
            for you.
          </Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading documents…</Text>
        </View>
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(d) => String(d.id)}
          renderItem={renderCard}
          extraData={pageTick}
          ListHeaderComponent={listHeader}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await checkBackend();
                await load();
                setRefreshing(false);
              }}
            />
          }
          ListEmptyComponent={
            <View style={styles.center}>
              <Feather name={error ? 'alert-triangle' : 'inbox'} size={22} color={error ? '#E5484D' : GRAY} />
              <Text style={[styles.centerText, error && { color: '#E5484D' }]}>
                {error
                  ? error
                  : filtersActive
                  ? 'No documents match these filters.'
                  : 'No documents have been uploaded yet.'}
              </Text>
              {error ? (
                <TouchableOpacity style={styles.retry} onPress={load} accessibilityRole="button">
                  <Text style={styles.retryText}>Retry</Text>
                </TouchableOpacity>
              ) : filtersActive ? (
                <TouchableOpacity style={styles.retry} onPress={clearFilters} accessibilityRole="button">
                  <Text style={styles.retryText}>Clear filters</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  listContent: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32 },

  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFF7E6',
    borderBottomWidth: 1,
    borderBottomColor: '#F2D9A6',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  noticeText: { flex: 1, fontFamily: FONT_FAMILY.regular, color: '#8A5A00', fontSize: 12.5, lineHeight: 18 },

  vesselCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: NAVY,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 14,
  },
  vesselIcon: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center', justifyContent: 'center',
  },
  vesselBody: { flex: 1 },
  vesselName: { fontFamily: FONT_FAMILY.extraBold, fontSize: 15.5, color: '#FFFFFF' },
  vesselMeta: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: '#C6D4EA', marginTop: 3, lineHeight: 16 },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: CARD_BG,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
  },
  searchInput: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 15, color: NAVY, paddingVertical: 0 },

  filterLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 11.5, color: GRAY, marginTop: 14, marginBottom: 6, letterSpacing: 0.4 },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 999,
    paddingHorizontal: 12,
    height: 32,
  },
  chipActive: { backgroundColor: BLUE, borderColor: BLUE },
  chipText: { fontFamily: FONT_FAMILY.semiBold, fontSize: 12.5, color: GRAY },
  chipTextActive: { color: '#FFFFFF' },
  chipCount: { backgroundColor: '#EEF2FA', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  chipCountActive: { backgroundColor: 'rgba(255,255,255,0.25)' },
  chipCountText: { fontFamily: FONT_FAMILY.bold, fontSize: 11, color: GRAY },
  chipCountTextActive: { color: '#FFFFFF' },

  resultRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16, marginBottom: 8 },
  resultLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  resultText: { fontFamily: FONT_FAMILY.bold, fontSize: 12.5, color: NAVY },
  syncPill: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  syncSpinner: { transform: [{ scale: 0.72 }] },
  syncPillText: { fontFamily: FONT_FAMILY.semiBold, fontSize: 11, color: BLUE },
  clearText: { fontFamily: FONT_FAMILY.bold, fontSize: 12.5, color: BLUE },

  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    shadowColor: NAVY,
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  cardIcon: {
    width: 42, height: 42, borderRadius: 11,
    backgroundColor: '#EAF2FF',
    alignItems: 'center', justifyContent: 'center',
    marginRight: 11,
  },
  cardBody: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 5 },
  cardTitle: { flex: 1, fontFamily: FONT_FAMILY.extraBold, fontSize: 14.5, color: NAVY, marginRight: 6 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 },
  metaText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY },

  cardRight: { alignItems: 'flex-end', marginLeft: 8, maxWidth: 132 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  badgeText: { fontFamily: FONT_FAMILY.extraBold, fontSize: 11 },

  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 44, paddingHorizontal: 24, gap: 10 },
  centerText: { fontFamily: FONT_FAMILY.regular, fontSize: 13.5, color: GRAY, textAlign: 'center', lineHeight: 20 },
  retry: { backgroundColor: BLUE, borderRadius: 10, paddingHorizontal: 18, paddingVertical: 9 },
  retryText: { fontFamily: FONT_FAMILY.bold, color: '#FFFFFF', fontSize: 13 },
});
