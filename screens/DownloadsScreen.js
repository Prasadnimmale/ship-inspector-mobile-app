import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Modal,
  Pressable,
  Alert,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import AppBar from '../components/AppBar';
import { useInspection } from '../services/InspectionContext';
import {
  fetchDownloadedDocuments,
  fetchNotificationsApi,
  downloadDocumentFileApi,
  documentKind,
  guessMimeType,
  formatFileSize,
  formatDateTime,
  ApiError,
} from '../services/api';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const CARD_BORDER = '#D6E2FF';

const FILTERS = [
  { key: 'all', label: 'All', icon: 'folder' },
  { key: 'pdf', label: 'PDFs', icon: 'file-text' },
  { key: 'image', label: 'Images', icon: 'image' },
];

function normalizeLocalUri(rawUri) {
  let uri = String(rawUri || '');
  if (!uri) return '';
  if (!uri.startsWith('file:///')) {
    if (uri.startsWith('file://')) uri = uri.replace(/^file:\/\//, 'file:///');
    else if (uri.startsWith('file:/')) uri = uri.replace(/^file:\//, 'file:///');
    else if (uri.startsWith('/')) uri = `file://${uri}`;
    else uri = `file:///${uri}`;
  }
  return uri;
}

function resolveKind(item) {
  if (item.kind === 'pdf' || item.kind === 'image') return item.kind;
  const text = `${item.mimeType || ''} ${item.fileName || ''}`.toLowerCase();
  if (text.includes('application/pdf') || text.includes('.pdf')) return 'pdf';
  if (text.includes('image/') || /\.(png|jpg|jpeg|gif|webp|bmp)\b/.test(text)) return 'image';
  return documentKind({ mimeType: item.mimeType, fileName: item.fileName });
}

export default function DownloadsScreen() {
  const { token, inspector } = useInspection();

  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [openingId, setOpeningId] = useState(null);
  const [viewerImage, setViewerImage] = useState(null);

  const load = useCallback(
    async (isRefresh) => {
      if (!isRefresh) setLoading(true);
      try {
        if (!token) {
          setItems([]);
          return;
        }
        const downloads = await fetchDownloadedDocuments(token, inspector).catch(() => []);

        const byKey = new Map();
        (downloads || []).forEach((d) => {
          if (!d || d.documentId == null) return;
          const k = `${d.documentId}:${d.versionNumber != null ? d.versionNumber : 'current'}`;
          byKey.set(k, {
            ...d,
            kind: resolveKind(d),
          });
        });

        const merged = Array.from(byKey.values()).sort(
          (a, b) => new Date(b.downloadedAt || 0) - new Date(a.downloadedAt || 0)
        );
        setItems(merged);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, inspector]
  );

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function launchSystemViewer(uri, mimeType, title, isPdf) {
    const resolvedMime = isPdf ? 'application/pdf' : mimeType || 'application/octet-stream';
    try {
      const previewFile = new File(uri);
      if (typeof previewFile.preview === 'function') {
        await previewFile.preview({
          mimeType: resolvedMime,
          title: title || 'Document',
        });
        return;
      }
    } catch {
      // Fallback to share sheet if ACTION_VIEW cannot be handled.
    }
    const available = await Sharing.isAvailableAsync();
    if (!available) {
      Alert.alert('Cannot open file', 'No viewer application was found on this device.');
      return;
    }
    await Sharing.shareAsync(uri, {
      mimeType: resolvedMime,
      dialogTitle: title || 'Document',
      UTI: isPdf ? 'com.adobe.pdf' : undefined,
    });
  }

  async function openDownloadedItem(item) {
    if (!item || item.documentId == null) return;
    setOpeningId(item.id);
    try {
      let uri = normalizeLocalUri(item.fileUri);
      let mimeType = item.mimeType || '';
      let fileName = item.fileName || item.title || `document-${item.documentId}`;
      let hasLocalFile = false;

      if (uri) {
        try {
          const existing = new File(uri);
          hasLocalFile = Boolean(existing.exists);
        } catch {
          hasLocalFile = false;
        }
      }

      if (!hasLocalFile) {
        const downloaded = await downloadDocumentFileApi(
          token,
          {
            id: item.documentId,
            versionNumber: item.versionNumber,
            title: item.title,
            fileName: item.fileName,
            mimeType: item.mimeType,
            vesselName: item.vesselName,
            jobCode: item.jobCode,
            jobId: item.jobId,
            vesselId: item.vesselId,
          },
          { recordDownload: true, inspector }
        );
        uri = normalizeLocalUri(downloaded.uri);
        mimeType = downloaded.detectedMimeType || mimeType || guessMimeType({ fileName: downloaded.name });
        fileName = item.fileName || downloaded.name || fileName;
        setItems((prev) =>
          prev.map((row) =>
            row.id === item.id ? { ...row, fileUri: uri, mimeType, fileSize: downloaded.size } : row
          )
        );
      }

      const kind = resolveKind({ ...item, fileUri: uri, mimeType, fileName });
      if (kind === 'image') {
        setViewerImage({
          uri,
          title: fileName,
          mimeType: mimeType || 'image/jpeg',
        });
        return;
      }

      await launchSystemViewer(uri, mimeType, fileName, kind === 'pdf');
    } catch (e) {
      Alert.alert(
        'Could not open document',
        e instanceof ApiError ? e.message : (e && e.message) || 'Please try again.'
      );
    } finally {
      setOpeningId(null);
    }
  }

  const filteredItems = items.filter((item) => {
    if (filter === 'all') return true;
    return resolveKind(item) === filter;
  });

  if (loading) {
    return (
      <View style={styles.flex}>
        <AppBar title="Downloads" showBack={false} />
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading downloaded documents…</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <AppBar title="Downloads" showBack={false} />

      {/* Filter chips: All | PDFs | Images */}
      <View style={styles.filterRow}>
        {FILTERS.map((f) => {
          const active = filter === f.key;
          return (
            <TouchableOpacity
              key={f.key}
              style={[styles.filterChip, active && styles.filterChipActive]}
              onPress={() => setFilter(f.key)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Filter by ${f.label}`}
            >
              <Feather name={f.icon} size={14} color={active ? '#FFFFFF' : BLUE} />
              <Text style={[styles.filterText, active && styles.filterTextActive]}>{f.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <FlatList
        data={filteredItems}
        keyExtractor={(item, i) => String(item.id != null ? item.id : i)}
        contentContainerStyle={filteredItems.length ? styles.list : styles.listEmpty}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(true);
            }}
            tintColor={BLUE}
          />
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <View style={styles.emptyIcon}>
              <Feather name="download" size={30} color={BLUE} />
            </View>
            <Text style={styles.emptyTitle}>No downloaded files yet</Text>
            <Text style={styles.emptyText}>
              Only PDFs and images you download using the Secure Download Check button will appear here.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const kind = resolveKind(item);
          const thumbUri =
            kind === 'image' && item.fileUri ? normalizeLocalUri(item.fileUri) : null;
          const isOpening = openingId === item.id;
          const sizeLabel = item.fileSize ? formatFileSize(item.fileSize) : null;

          return (
            <TouchableOpacity
              style={styles.card}
              onPress={() => openDownloadedItem(item)}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.title}`}
            >
              <View style={styles.cardHeader}>
                <View
                  style={[
                    styles.typeBadge,
                    kind === 'pdf' ? styles.typeBadgePdf : styles.typeBadgeImg,
                  ]}
                >
                  <Feather
                    name={kind === 'pdf' ? 'file-text' : 'image'}
                    size={18}
                    color={kind === 'pdf' ? '#E5484D' : BLUE}
                  />
                </View>
                <View style={styles.cardInfo}>
                  <Text style={styles.title} numberOfLines={2}>
                    {item.title}
                  </Text>
                  <Text style={styles.metaText} numberOfLines={1}>
                    {item.fileName}
                    {sizeLabel ? ` · ${sizeLabel}` : ''}
                  </Text>
                  {item.vesselName || item.jobCode ? (
                    <Text style={styles.vesselText} numberOfLines={1}>
                      {item.vesselName || 'Vessel'}
                      {item.jobCode ? ` · ${item.jobCode}` : ''}
                    </Text>
                  ) : null}
                </View>
              </View>

              {thumbUri ? (
                <TouchableOpacity
                  style={styles.imagePreviewBox}
                  onPress={() => openDownloadedItem(item)}
                  activeOpacity={0.9}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={`View image ${item.fileName}`}
                >
                  <Image source={{ uri: thumbUri }} style={styles.imagePreview} resizeMode="contain" />
                </TouchableOpacity>
              ) : null}

              <View style={styles.cardFooter}>
                {item.downloadedAt ? (
                  <Text style={styles.time}>{formatDateTime(item.downloadedAt)}</Text>
                ) : (
                  <View />
                )}
                <TouchableOpacity
                  style={[
                    styles.viewDocBtn,
                    kind === 'pdf' ? styles.viewPdfBtn : styles.viewImgBtn,
                  ]}
                  onPress={() => openDownloadedItem(item)}
                  disabled={isOpening}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={kind === 'pdf' ? 'Open PDF' : 'View Image'}
                >
                  {isOpening ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Feather
                        name={kind === 'pdf' ? 'external-link' : 'maximize-2'}
                        size={13}
                        color="#FFFFFF"
                      />
                      <Text style={styles.viewDocBtnText}>
                        {kind === 'pdf' ? 'Open PDF' : 'View Image'}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </TouchableOpacity>
          );
        }}
      />

      {/* Full-screen Image Viewer Modal */}
      <Modal
        visible={Boolean(viewerImage)}
        transparent
        animationType="fade"
        onRequestClose={() => setViewerImage(null)}
        statusBarTranslucent
      >
        <View style={styles.modalBackdrop}>
          {viewerImage ? (
            <>
              <Image
                source={{ uri: viewerImage.uri }}
                style={styles.modalImage}
                resizeMode="contain"
              />
              <Pressable
                style={styles.modalClose}
                onPress={() => setViewerImage(null)}
                accessibilityRole="button"
                accessibilityLabel="Close image viewer"
                hitSlop={10}
              >
                <Feather name="x" size={22} color="#FFFFFF" />
              </Pressable>
              <TouchableOpacity
                style={styles.modalOpenExternal}
                onPress={() =>
                  launchSystemViewer(
                    viewerImage.uri,
                    viewerImage.mimeType,
                    viewerImage.title,
                    false
                  )
                }
                accessibilityRole="button"
                accessibilityLabel="Open image in external viewer"
              >
                <Feather name="external-link" size={14} color="#FFFFFF" />
                <Text style={styles.modalOpenExternalText}>Open in External Viewer</Text>
              </TouchableOpacity>
              <Text style={styles.modalCaption} numberOfLines={1}>
                {viewerImage.title}
              </Text>
            </>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#FFFFFF' },
  center: { flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  centerText: { fontFamily: FONT_FAMILY.regular, color: GRAY, marginTop: 10, fontSize: 14 },

  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF2FA',
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#EEF4FF',
    borderWidth: 1,
    borderColor: '#CFE0FF',
  },
  filterChipActive: {
    backgroundColor: BLUE,
    borderColor: BLUE,
  },
  filterText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12.5,
    color: BLUE,
  },
  filterTextActive: {
    color: '#FFFFFF',
  },

  list: { padding: 16, paddingBottom: 96 },
  listEmpty: { flexGrow: 1 },

  card: {
    backgroundColor: '#F7F9FF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 14,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  typeBadge: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typeBadgePdf: {
    backgroundColor: '#FFE5E5',
  },
  typeBadgeImg: {
    backgroundColor: '#E5F0FF',
  },
  cardInfo: {
    flex: 1,
  },
  title: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 15,
    color: NAVY,
    lineHeight: 20,
  },
  metaText: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    color: GRAY,
    marginTop: 3,
  },
  vesselText: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 11.5,
    color: BLUE,
    marginTop: 2,
  },

  imagePreviewBox: {
    marginTop: 12,
    height: 160,
    borderRadius: 10,
    backgroundColor: '#0F1D33',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: CARD_BORDER,
  },
  imagePreview: {
    width: '100%',
    height: '100%',
  },

  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  time: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 11,
    color: '#8A94A8',
  },
  viewDocBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  viewPdfBtn: {
    backgroundColor: BLUE,
  },
  viewImgBtn: {
    backgroundColor: NAVY,
  },
  viewDocBtnText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4,12,26,0.96)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalImage: {
    width: '100%',
    height: '82%',
  },
  modalClose: {
    position: 'absolute',
    top: 46,
    right: 18,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalOpenExternal: {
    position: 'absolute',
    bottom: 74,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(24, 121, 214, 0.92)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  modalOpenExternalText: {
    fontFamily: FONT_FAMILY.bold,
    color: '#FFFFFF',
    fontSize: 12.5,
  },
  modalCaption: {
    position: 'absolute',
    bottom: 40,
    left: 24,
    right: 24,
    fontFamily: FONT_FAMILY.medium,
    textAlign: 'center',
    color: '#D8E2F2',
    fontSize: 12.5,
  },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: '#EEF4FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 17, color: NAVY },
  emptyText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, textAlign: 'center', lineHeight: 20, marginTop: 6, maxWidth: 280 },
});

