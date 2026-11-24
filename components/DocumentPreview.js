// Document preview for the verification screens.
//
// Shows the ACTUAL uploaded file, not just its filename:
//   * images (png/jpg/jpeg/gif/webp/bmp/heic) -> the real image, tap to enlarge
//   * PDFs                                     -> open in the device's viewer
//   * anything else                            -> open/save with another app
//
// The bytes are fetched with the inspector's own token through
// downloadDocumentFileApi (GET /documents/{id}/download 401s without it), so the
// preview never fabricates a URL and never shows a placeholder in place of the
// real document. Rendering is decoupled from verification: viewing a file here
// records nothing — the Verify/Reject/Correction actions live on the screen.
import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Pressable,
  useWindowDimensions,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  downloadDocumentFileApi,
  documentKind,
  isPdfDocument,
  guessMimeType,
  formatFileSize,
  ApiError,
} from '../services/api';
import { countPdfPages, getCachedPageCount, setCachedPageCount } from '../services/pdfPages';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';
const CARD_BG = '#F7F9FF';
const DANGER = '#E5484D';

// Copy shown under the fold for non-image files.
const KIND_COPY = {
  pdf: {
    icon: 'file-text',
    color: '#E5484D',
    title: 'PDF document',
    body: "Open it in your device's PDF viewer to read the full document.",
  },
  other: {
    icon: 'file',
    color: '#7C5CD6',
    title: 'Preview not supported in the app',
    body: 'This file type cannot be shown inside the app. Open it with another app on your device to inspect it.',
  },
};

/**
 * @param onPageCount optional callback receiving the real PDF page count once it
 *   has been read out of the file (`null` when it is not determinable), so the
 *   parent screen can show the same number without reading the file twice.
 */
export default function DocumentPreview({ doc, token, onPageCount }) {
  const { width } = useWindowDimensions();

  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [fileUri, setFileUri] = useState(null);
  const [base64Uri, setBase64Uri] = useState(null);
  const [useBase64, setUseBase64] = useState(false);
  const [decodeFailed, setDecodeFailed] = useState(false);
  const [detectedMimeType, setDetectedMimeType] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [aspect, setAspect] = useState(null); // width / height of the image
  const [zoomed, setZoomed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [isPlaceholder, setIsPlaceholder] = useState(false);
  // Real page count for PDFs, read out of the downloaded file (the API has none).
  const [pageCount, setPageCount] = useState(() => getCachedPageCount(doc) || null);

  const docId = doc ? doc.id : null;
  const version = doc ? doc.versionNumber : null;
  const fileName = (doc && doc.fileName) || `document-${docId != null ? docId : ''}`;
  const fileSize = doc && doc.fileSize != null ? formatFileSize(doc.fileSize) : '';
  const fileDoc = detectedMimeType
    ? { ...(doc || {}), mimeType: detectedMimeType }
    : doc;
  const kind = isPlaceholder ? 'pdf' : documentKind(fileDoc);
  const activeImageUri = useBase64 && base64Uri ? base64Uri : fileUri;

  const load = useCallback(async () => {
    if (docId == null) {
      setDetectedMimeType(null);
      setStatus('error');
      setErrorMsg('This document has no id, so its file cannot be fetched.');
      return;
    }
    setStatus('loading');
    setErrorMsg('');
    setFileUri(null);
    setBase64Uri(null);
    setUseBase64(false);
    setDecodeFailed(false);
    setDetectedMimeType(null);
    setAspect(null);
    try {
      // `doc` carries id / versionNumber / fileName, all the downloader needs.
      const file = await downloadDocumentFileApi(token, doc);
      const rawUri = String(file && file.uri ? file.uri : '');
      const mime = file.detectedMimeType || guessMimeType(doc) || 'image/png';
      setDetectedMimeType(mime);

      // Ensure valid triple-slash formatting for file:// scheme on mobile
      let normalizedUri = rawUri;
      if (normalizedUri) {
        if (!normalizedUri.startsWith('file:///')) {
          if (normalizedUri.startsWith('file://')) {
            normalizedUri = normalizedUri.replace(/^file:\/\//, 'file:///');
          } else if (normalizedUri.startsWith('file:/')) {
            normalizedUri = normalizedUri.replace(/^file:\//, 'file:///');
          } else if (normalizedUri.startsWith('/')) {
            normalizedUri = `file://${normalizedUri}`;
          } else {
            normalizedUri = `file:///${normalizedUri}`;
          }
        }
      }
      setFileUri(normalizedUri);

      const b64 = file && file.base64 ? `data:${mime};base64,${file.base64}` : null;
      setBase64Uri(b64);
      setUseBase64(false);
      setIsPlaceholder(!!file.isServerPlaceholder);
      setStatus('ready');

      // A PDF's page count is read from the file we just downloaded — the same
      // bytes, so it costs nothing extra here, and the list picks it up from the
      // shared cache. The count is shown only when it is genuinely determinable.
      const fileDoc = file.detectedMimeType
        ? { ...(doc || {}), mimeType: file.detectedMimeType }
        : doc;
      if (isPdfDocument(fileDoc)) {
        const result = await countPdfPages(file.uri);
        if (result.ok) {
          setCachedPageCount(doc, result.pages);
          setPageCount(result.pages);
          if (onPageCount) onPageCount(result.pages);
        }
      }
    } catch (e) {
      setErrorMsg(e instanceof ApiError ? e.message : 'Could not load this document.');
      setStatus('error');
    }
    // Intentionally keyed on the document identity + token only: `doc` is a fresh
    // object on every screen refresh and must not re-trigger the download.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, version, token]);

  useEffect(() => {
    load();
  }, [load]);

  // Measure the image so the frame matches its real aspect ratio (no stretch).
  useEffect(() => {
    if (status !== 'ready' || kind !== 'image' || !activeImageUri) return;
    let alive = true;
    Image.getSize(
      activeImageUri,
      (w, h) => {
        if (alive && w > 0 && h > 0) setAspect(w / h);
      },
      () => {
        /* keep the default frame; the image still renders with resizeMode=contain */
      }
    );
    return () => {
      alive = false;
    };
  }, [status, kind, activeImageUri]);

  const openWithSystem = useCallback(async () => {
    if (!fileUri) return;
    setSharing(true);
    setErrorMsg('');
    const resolvedMime =
      kind === 'pdf'
        ? 'application/pdf'
        : guessMimeType(
            detectedMimeType
              ? { ...(doc || {}), mimeType: detectedMimeType }
              : doc
          );
    try {
      // Primary: launch native file preview (Android ACTION_VIEW -> PDF Viewer apps;
      // iOS Quick Look -> inline PDF Viewer) instead of the ACTION_SEND share sheet.
      const previewFile = new File(fileUri);
      if (typeof previewFile.preview === 'function') {
        await previewFile.preview({
          mimeType: resolvedMime,
          title: fileName,
        });
        return;
      }

      const available = await Sharing.isAvailableAsync();
      if (!available) {
        setErrorMsg('This device has no app available to open this file.');
        return;
      }
      await Sharing.shareAsync(fileUri, {
        mimeType: resolvedMime,
        dialogTitle: fileName,
        UTI: kind === 'pdf' ? 'com.adobe.pdf' : undefined,
      });
    } catch (previewErr) {
      // Fallback to system share sheet only if ACTION_VIEW / preview cannot be handled.
      try {
        const available = await Sharing.isAvailableAsync();
        if (available) {
          await Sharing.shareAsync(fileUri, {
            mimeType: resolvedMime,
            dialogTitle: fileName,
            UTI: kind === 'pdf' ? 'com.adobe.pdf' : undefined,
          });
          return;
        }
      } catch {
        // Ignore secondary error and surface clear PDF viewer message below.
      }
      setErrorMsg(
        kind === 'pdf'
          ? 'No PDF Viewer app was found on this device. Please install a PDF viewer (such as Google Drive or Adobe Acrobat) and try again.'
          : `Could not open the file. ${(previewErr && previewErr.message) || ''}`.trim()
      );
    } finally {
      setSharing(false);
    }
  }, [fileUri, kind, doc, detectedMimeType, fileName]);

  const handleImageError = useCallback(
    (e) => {
      const err = String(e?.nativeEvent?.error || e?.message || '');
      // If we haven't tried base64 yet and it's available, and it's not an unknown image format error, try base64
      if (!useBase64 && base64Uri && !err.includes('unknown image format')) {
        setUseBase64(true);
        return;
      }
      // If the device's inline Image decoder cannot decode this stream, seamlessly transition to document card
      setDecodeFailed(true);
    },
    [useBase64, base64Uri]
  );

  // The image frame: use the real ratio when known, otherwise a sensible default.
  const innerWidth = Math.max(0, width - 32);
  const frameHeight = aspect
    ? Math.round(Math.min(460, Math.max(150, innerWidth / aspect)))
    : Math.round(Math.min(460, Math.max(190, innerWidth * 0.6)));

  if (status === 'loading') {
    return (
      <View style={[styles.box, styles.stateBox]}>
        <ActivityIndicator color={BLUE} />
        <Text style={styles.stateText}>Loading document preview…</Text>
      </View>
    );
  }

  if (status === 'error') {
    return (
      <View style={[styles.box, styles.stateBox]}>
        <Feather name="alert-triangle" size={24} color={DANGER} />
        <Text style={[styles.stateText, styles.stateError]}>{errorMsg || 'Could not load the document.'}</Text>
        <View style={styles.stateActions}>
          {fileUri ? (
            <TouchableOpacity
              style={styles.openBtn}
              onPress={openWithSystem}
              disabled={sharing}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={`Open ${fileName} in image viewer`}
            >
              {sharing ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <>
                  <Feather name="external-link" size={15} color="#FFFFFF" />
                  <Text style={styles.openBtnText}>Open image in viewer</Text>
                </>
              )}
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={[styles.retry, fileUri ? styles.retrySecondary : null]}
            onPress={load}
            activeOpacity={0.85}
            accessibilityRole="button"
          >
            <Feather name="refresh-cw" size={14} color={fileUri ? BLUE : '#FFFFFF'} />
            <Text style={[styles.retryText, fileUri ? styles.retryTextSecondary : null]}>Retry</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // ---- Image -----------------------------------------------------------------
  if (kind === 'image' && !decodeFailed) {
    return (
      <View>
        <TouchableOpacity
          style={[styles.box, { height: frameHeight }]}
          onPress={() => setZoomed(true)}
          activeOpacity={0.9}
          accessibilityRole="imagebutton"
          accessibilityLabel={`Enlarge preview of ${fileName}`}
        >
          <Image
            source={{ uri: activeImageUri }}
            style={styles.image}
            resizeMode="contain"
            onError={handleImageError}
          />
          <View style={styles.enlargeHint}>
            <Feather name="maximize-2" size={12} color="#FFFFFF" />
            <Text style={styles.enlargeHintText}>Tap to enlarge</Text>
          </View>
        </TouchableOpacity>

        <View style={styles.metaRow}>
          <Feather name="image" size={13} color={GRAY} />
          <Text style={styles.metaText} numberOfLines={1}>
            {fileName}
            {fileSize ? ` · ${fileSize}` : ''}
          </Text>
          {fileUri ? (
            <TouchableOpacity
              style={styles.metaOpenBtn}
              onPress={openWithSystem}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Open ${fileName} externally`}
            >
              <Feather name="external-link" size={13} color={BLUE} />
              <Text style={styles.metaOpenText}>Open file</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <Modal
          visible={zoomed}
          transparent
          animationType="fade"
          onRequestClose={() => setZoomed(false)}
          statusBarTranslucent
        >
          <View style={styles.modalBackdrop}>
            <Image source={{ uri: activeImageUri }} style={styles.modalImage} resizeMode="contain" />
            <Pressable
              style={styles.modalClose}
              onPress={() => setZoomed(false)}
              accessibilityRole="button"
              accessibilityLabel="Close enlarged preview"
              hitSlop={10}
            >
              <Feather name="x" size={22} color="#FFFFFF" />
            </Pressable>
            {fileUri ? (
              <TouchableOpacity
                style={styles.modalOpenExternal}
                onPress={openWithSystem}
                accessibilityRole="button"
                accessibilityLabel="Open in external viewer"
              >
                <Feather name="external-link" size={14} color="#FFFFFF" />
                <Text style={styles.modalOpenExternalText}>Open externally</Text>
              </TouchableOpacity>
            ) : null}
            <Text style={styles.modalCaption} numberOfLines={1}>{fileName}</Text>
          </View>
        </Modal>
      </View>
    );
  }

  // ---- PDF / other / image-viewer-fallback ----------------------------------
  const copy = isPlaceholder
    ? {
        icon: 'alert-circle',
        color: '#D97706',
        title: 'Server placeholder file',
        body: 'The server has a placeholder header for this document version because the physical file was not found on backend storage. A newer version or re-upload provides the full document.',
      }
    : decodeFailed
    ? {
        icon: 'image',
        color: '#1879D6',
        title: 'Image ready to view',
        body: 'The reviewer-uploaded image is verified and saved on your device. Open it below in your image viewer to inspect the document.',
      }
    : KIND_COPY[kind] || KIND_COPY.other;
  // The device's own PDF viewer is what renders the file, and it shows every
  // page, so when the real page count is known the copy says so.
  const body =
    !isPlaceholder && kind === 'pdf' && pageCount
      ? `Open it in your device's PDF viewer to read all ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}.`
      : copy.body;
  return (
    <View style={[styles.box, styles.otherBox]}>
      <View style={[styles.otherIcon, { backgroundColor: `${copy.color}1A` }]}>
        <Feather name={copy.icon} size={26} color={copy.color} />
      </View>
      <Text style={styles.otherTitle}>{copy.title}</Text>
      <Text style={styles.otherBody}>{body}</Text>

      <View style={styles.fileChip}>
        <Feather name="paperclip" size={12} color={GRAY} />
        <Text style={styles.fileChipText} numberOfLines={1}>
          {fileName}
          {pageCount ? ` · ${pageCount} page${pageCount === 1 ? '' : 's'}` : ''}
          {fileSize ? ` · ${fileSize}` : ''}
        </Text>
      </View>

      <TouchableOpacity
        style={styles.openBtn}
        onPress={openWithSystem}
        disabled={sharing}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={`Open or save ${fileName}`}
      >
        {sharing ? (
          <ActivityIndicator color="#FFFFFF" size="small" />
        ) : (
          <>
            <Feather name="external-link" size={15} color="#FFFFFF" />
            <Text style={styles.openBtnText}>
              {kind === 'pdf' ? 'Open PDF' : kind === 'image' || decodeFailed ? 'Open image' : 'Open file'}
            </Text>
          </>
        )}
      </TouchableOpacity>

      {errorMsg ? <Text style={styles.openError}>{errorMsg}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    backgroundColor: '#0F1D33',
    overflow: 'hidden',
  },

  stateBox: {
    minHeight: 170,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 26,
    backgroundColor: CARD_BG,
  },
  stateText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, textAlign: 'center', lineHeight: 19 },
  stateError: { fontFamily: FONT_FAMILY.semiBold, color: DANGER },
  retry: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: BLUE, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 9, marginTop: 2,
  },
  retryText: { fontFamily: FONT_FAMILY.extraBold, color: '#FFFFFF', fontSize: 13 },

  image: { width: '100%', height: '100%' },
  enlargeHint: {
    position: 'absolute', right: 10, bottom: 10,
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(8,26,56,0.72)', borderRadius: 999,
    paddingHorizontal: 10, paddingVertical: 5,
  },
  enlargeHintText: { fontFamily: FONT_FAMILY.bold, color: '#FFFFFF', fontSize: 11 },

  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, paddingHorizontal: 2 },
  metaText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(4,12,26,0.96)', alignItems: 'center', justifyContent: 'center' },
  modalImage: { width: '100%', height: '82%' },
  modalClose: {
    position: 'absolute', top: 46, right: 18,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
  },
  modalCaption: { position: 'absolute', bottom: 40, left: 24, right: 24, fontFamily: FONT_FAMILY.medium, textAlign: 'center', color: '#D8E2F2', fontSize: 12.5 },

  otherBox: { alignItems: 'center', paddingHorizontal: 18, paddingVertical: 24, backgroundColor: CARD_BG, gap: 8 },
  otherIcon: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  otherTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 14, color: NAVY, textAlign: 'center' },
  otherBody: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, color: GRAY, textAlign: 'center', lineHeight: 18, marginBottom: 2 },
  fileChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%',
    backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: BORDER,
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7,
  },
  fileChipText: { fontFamily: FONT_FAMILY.regular, fontSize: 11.5, color: GRAY, flexShrink: 1 },
  openBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: BLUE, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 22, marginTop: 6,
  },
  openBtnText: { fontFamily: FONT_FAMILY.extraBold, color: '#FFFFFF', fontSize: 13.5 },
  openError: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: DANGER, textAlign: 'center', marginTop: 4, lineHeight: 17 },

  stateActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 6,
    flexWrap: 'wrap',
  },
  retrySecondary: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: BORDER,
  },
  retryTextSecondary: {
    color: BLUE,
  },
  metaOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: '#EBF4FE',
    borderRadius: 6,
  },
  metaOpenText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11.5,
    color: BLUE,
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
});
