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
import Button from '../components/Button';
import { useInspection } from '../services/InspectionContext';
import { useAutoSync } from '../services/useAutoSync';
import {
  fetchNotificationsApi,
  markNotificationReadApi,
  markAllNotificationsReadApi,
  countUnreadNotifications,
  downloadDocumentFileApi,
  documentKind,
  guessMimeType,
  docStatusMeta,
  formatDateTime,
  ApiError,
} from '../services/api';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const CARD_BORDER = '#D6E2FF';

function inferNotificationFileKind(item) {
  const meta = (item && item.meta) || {};
  if (meta.kind === 'pdf' || meta.kind === 'image') return meta.kind;
  const text = `${meta.mimeType || ''} ${meta.fileName || ''} ${item?.body || ''}`.toLowerCase();
  if (text.includes('application/pdf') || text.includes('.pdf')) return 'pdf';
  if (
    text.includes('image/') ||
    /\.(png|jpg|jpeg|gif|webp|bmp)\b/.test(text)
  ) {
    return 'image';
  }
  return documentKind({ mimeType: meta.mimeType, fileName: meta.fileName });
}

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

/**
 * Notifications — GET /notifications for the signed-in user, with
 * POST /notifications/{id}/read and POST /notifications/read-all, plus
 * direct PDF & Image viewing for downloaded document notifications.
 */
export default function NotificationsScreen({ navigation }) {
  const { token } = useInspection();

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [markingAll, setMarkingAll] = useState(false);
  const [openingId, setOpeningId] = useState(null);
  const [viewerImage, setViewerImage] = useState(null); // { uri, title, mimeType }

  const load = useCallback(
    async (arg) => {
      const isBackgroundPoll = Boolean(
        arg === true || (arg && typeof arg === 'object' && arg.isBackgroundPoll)
      );
      if (!token) {
        setLoading(false);
        setError('Your session has expired. Please log in again.');
        return;
      }
      if (!isBackgroundPoll && items.length === 0) setLoading(true);
      if (!isBackgroundPoll) setError('');
      try {
        setItems(await fetchNotificationsApi(token));
        setError('');
      } catch (e) {
        if (!isBackgroundPoll || items.length === 0) {
          setError(e instanceof ApiError ? e.message : 'Could not load notifications.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, items.length]
  );

  // Automatically sync every 4s while active so any vessel document uploaded
  // by the reviewer on the website appears in Notifications automatically.
  useAutoSync(load, { intervalMs: 4000, enabled: Boolean(token) });

  const unread = countUnreadNotifications(items);

  async function markItemRead(item) {
    if (!item || item.read) return;
    setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
    try {
      await markNotificationReadApi(token, item.id);
    } catch {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: false } : n)));
    }
  }

  async function openDocumentReview(item) {
    await markItemRead(item);
    const meta = item && item.meta;
    if (!meta || meta.documentId == null) return;
    navigation.navigate('DocumentReview', {
      documentId: meta.documentId,
      jobId: meta.jobId != null ? meta.jobId : undefined,
      vesselId: meta.vesselId != null ? meta.vesselId : undefined,
    });
  }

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

  async function viewNotificationDocument(item) {
    await markItemRead(item);
    const meta = item && item.meta;
    if (!meta || meta.documentId == null || item.type === 'secure_download_check_failed') {
      return;
    }

    setOpeningId(item.id);
    try {
      let uri = normalizeLocalUri(meta.fileUri);
      let mimeType = meta.mimeType || '';
      let fileName = meta.fileName || meta.title || item.title || `document-${meta.documentId}`;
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
        const downloaded = await downloadDocumentFileApi(token, {
          id: meta.documentId,
          versionNumber: meta.versionNumber,
          title: meta.title,
          fileName: meta.fileName,
          mimeType: meta.mimeType,
          vesselName: meta.vesselName,
          jobCode: meta.jobCode,
          jobId: meta.jobId,
          vesselId: meta.vesselId,
        });
        uri = normalizeLocalUri(downloaded.uri);
        mimeType = downloaded.detectedMimeType || mimeType || guessMimeType({ fileName: downloaded.name });
        fileName = meta.fileName || downloaded.name || fileName;
        setItems((prev) =>
          prev.map((n) =>
            n.id === item.id
              ? { ...n, meta: { ...(n.meta || {}), fileUri: uri, mimeType, fileName } }
              : n
          )
        );
      }

      const kind = inferNotificationFileKind({
        ...item,
        meta: { ...meta, fileUri: uri, mimeType, fileName },
      });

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

  async function markAll() {
    setMarkingAll(true);
    const snapshot = items;
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    try {
      await markAllNotificationsReadApi(token);
    } catch {
      setItems(snapshot);
    } finally {
      setMarkingAll(false);
    }
  }

  if (loading) {
    return (
      <View style={styles.flex}>
        <AppBar title="Notifications" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <ActivityIndicator color={BLUE} />
          <Text style={styles.centerText}>Loading notifications…</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.flex}>
      <AppBar title="Notifications" onBack={() => navigation.goBack()} />

      {unread > 0 ? (
        <View style={styles.toolbar}>
          <Text style={styles.toolbarText}>{unread} unread</Text>
          <TouchableOpacity onPress={markAll} disabled={markingAll} style={styles.markAllBtn} activeOpacity={0.7}>
            {markingAll ? (
              <ActivityIndicator size="small" color={BLUE} />
            ) : (
              <>
                <Feather name="check-circle" size={15} color={BLUE} />
                <Text style={styles.markAllText}>Mark all as read</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Feather name="alert-circle" size={15} color="#E5484D" />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : null}

      <FlatList
        data={items}
        keyExtractor={(item, i) => String(item.id != null ? item.id : i)}
        contentContainerStyle={items.length ? styles.list : styles.listEmpty}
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
          error ? (
            <Button title="Retry" variant="secondary" onPress={() => load()} style={styles.retry} />
          ) : (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Feather name="bell" size={30} color={BLUE} />
              </View>
              <Text style={styles.emptyTitle}>No notifications</Text>
              <Text style={styles.emptyText}>
                You are all caught up. Updates about your documents and inspections will appear here.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => {
          const meta = (item && item.meta) || null;
          const hasDoc = Boolean(
            meta &&
              meta.documentId != null &&
              item.type !== 'secure_download_check_failed'
          );
          const fileKind = hasDoc ? inferNotificationFileKind(item) : null;
          const thumbUri =
            hasDoc && fileKind === 'image' && meta && meta.fileUri
              ? normalizeLocalUri(meta.fileUri)
              : null;
          const isOpening = openingId === item.id;
          const statusStyle = meta && meta.statusLabel ? docStatusMeta(meta.statusLabel) : null;

          return (
            <TouchableOpacity
              style={[styles.card, !item.read && styles.cardUnread]}
              onPress={() => (hasDoc ? openDocumentReview(item) : markItemRead(item))}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={item.title}
            >
              <View style={styles.cardTop}>
                <View style={[styles.dot, item.read && styles.dotRead]} />
                <Text style={[styles.title, !item.read && styles.titleUnread]} numberOfLines={2}>
                  {item.title}
                </Text>
                {statusStyle && meta.statusLabel ? (
                  <View style={[styles.statusBadge, { backgroundColor: statusStyle.bg }]}>
                    <Feather name={statusStyle.icon || 'file-text'} size={11} color={statusStyle.fg} />
                    <Text style={[styles.statusBadgeText, { color: statusStyle.fg }]}>
                      {meta.statusLabel}
                    </Text>
                  </View>
                ) : null}
              </View>

              {hasDoc && (meta.title || meta.uploadedBy) ? (
                <View style={styles.metaInfoRow}>
                  {meta.title ? (
                    <View style={styles.metaChip}>
                      <Feather name="file" size={12} color={BLUE} />
                      <Text style={styles.metaChipText} numberOfLines={1}>
                        {meta.title}
                      </Text>
                    </View>
                  ) : null}
                  {meta.uploadedBy ? (
                    <View style={styles.metaChip}>
                      <Feather name="upload-cloud" size={12} color={GRAY} />
                      <Text style={styles.metaChipText} numberOfLines={1}>
                        Uploaded by {meta.uploadedBy}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}

              {item.body ? <Text style={styles.body}>{item.body}</Text> : null}

              {thumbUri ? (
                <TouchableOpacity
                  style={styles.imagePreviewBox}
                  onPress={() => viewNotificationDocument(item)}
                  activeOpacity={0.9}
                  accessibilityRole="imagebutton"
                  accessibilityLabel="Tap to view uploaded image"
                >
                  <Image source={{ uri: thumbUri }} style={styles.imagePreview} resizeMode="contain" />
                </TouchableOpacity>
              ) : null}

              {hasDoc ? (
                <View style={styles.docActionRow}>
                  <TouchableOpacity
                    style={[
                      styles.viewDocBtn,
                      fileKind === 'pdf' ? styles.viewPdfBtn : styles.viewImgBtn,
                    ]}
                    onPress={() => viewNotificationDocument(item)}
                    disabled={isOpening}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel={fileKind === 'pdf' ? 'View PDF' : 'View Image'}
                  >
                    {isOpening ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Feather
                          name={fileKind === 'pdf' ? 'file-text' : 'image'}
                          size={14}
                          color="#FFFFFF"
                        />
                        <Text style={styles.viewDocBtnText}>
                          {fileKind === 'pdf'
                            ? 'View PDF'
                            : fileKind === 'image'
                            ? 'View Image'
                            : 'View Document'}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.verifyDocBtn}
                    onPress={() => openDocumentReview(item)}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel="Verify Document"
                  >
                    <Feather name="check-square" size={14} color={BLUE} />
                    <Text style={styles.verifyDocBtnText}>Verify Document</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {item.createdAt ? <Text style={styles.time}>{formatDateTime(item.createdAt)}</Text> : null}
            </TouchableOpacity>
          );
        }}
      />

      {/* Full-screen Image Viewer Modal for downloaded image notifications */}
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

  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF2FA',
  },
  toolbarText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, color: GRAY },
  markAllBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, paddingLeft: 8 },
  markAllText: { fontFamily: FONT_FAMILY.bold, color: BLUE, fontSize: 13, marginLeft: 6 },

  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF1F1',
    borderWidth: 1,
    borderColor: '#FFD2D2',
    borderRadius: 10,
    padding: 10,
    margin: 16,
  },
  errorText: { fontFamily: FONT_FAMILY.regular, color: '#E5484D', fontSize: 13, marginLeft: 8, flex: 1 },

  list: { padding: 16 },
  listEmpty: { flexGrow: 1 },

  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 14,
    marginBottom: 10,
  },
  cardUnread: { backgroundColor: '#F4F7FF', borderColor: '#BFD4FF' },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: BLUE, marginRight: 8 },
  dotRead: { backgroundColor: '#D5DCE8' },
  title: { flex: 1, fontFamily: FONT_FAMILY.semiBold, fontSize: 15, color: NAVY },
  titleUnread: { fontFamily: FONT_FAMILY.extraBold },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    marginLeft: 8,
  },
  statusBadgeText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10.5,
  },
  metaInfoRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#EEF4FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  metaChipText: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 11.5,
    color: NAVY,
  },
  body: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, lineHeight: 19, marginTop: 6 },
  time: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#8A94A8', marginTop: 8 },

  imagePreviewBox: {
    marginTop: 10,
    height: 150,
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
  docActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
    flexWrap: 'wrap',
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
    backgroundColor: '#12233F',
  },
  viewDocBtnText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
  verifyDocBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1.5,
    borderColor: BLUE,
    backgroundColor: '#FFFFFF',
  },
  verifyDocBtnText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 12.5,
    color: BLUE,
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
  retry: { marginTop: 16, paddingHorizontal: 32 },
});
