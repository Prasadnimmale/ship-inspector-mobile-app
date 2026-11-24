import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Image, Alert, ActivityIndicator } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import AppBar from '../components/AppBar';
import Button from '../components/Button';
import Header from '../components/Header';
import { useInspection } from '../services/InspectionContext';
import { normalizeGrade } from '../services/grades';
import { mediaUrlOf, photoSource } from '../services/mobileApi';
import { checklistIsReadOnly, inspectionEditLock } from '../services/inspectionRules';
import { FONT_FAMILY } from '../theme/typography';

/**
 * Photo evidence for one checklist item.
 *
 * The photo is uploaded to the backend (POST /api/v1/mobile/inspector/upload-photo)
 * and then attached to the item's response, so the reviewer sees it in the
 * Punch List. Nothing is kept only on the phone: if the upload fails the screen
 * says so instead of pretending the evidence was saved.
 */
export default function PhotoEvidenceScreen({ route, navigation }) {
  const { checklist, checklistMeta, items, attachPhoto, job, selectedShip, token } = useInspection();
  const itemId = route.params?.itemId;
  const item = items.find((i) => i.id === itemId);

  const [selectedAsset, setSelectedAsset] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const uploadingRef = useRef(false);

  const saved = (itemId && checklist[itemId]) || {};
  const readOnly = checklistIsReadOnly(job || selectedShip, checklistMeta);
  const serverPhoto = saved.photo || null;
  const preview = (selectedAsset && selectedAsset.uri) || serverPhoto;
  const savedPhotos = Array.isArray(saved.photoEvidence) && saved.photoEvidence.length
    ? saved.photoEvidence.map(mediaUrlOf).filter(Boolean)
    : saved.pendingPhotoUri
    ? [saved.pendingPhotoUri]
    : serverPhoto
    ? [serverPhoto]
    : [];
  const readOnlyReason =
    checklistMeta.lockReason ||
    inspectionEditLock(job || selectedShip) ||
    'This checklist is locked by the server. Evidence is read-only.';

  async function upload(asset) {
    if (readOnly) {
      setError(readOnlyReason);
      return;
    }
    if (uploadingRef.current) return;
    const normalizedAsset = {
      uri: asset && asset.uri,
      fileName: (asset && (asset.fileName || asset.name)) || 'photo.jpg',
      mimeType: (asset && (asset.mimeType || asset.type)) || 'image/jpeg',
    };
    uploadingRef.current = true;
    setSelectedAsset(normalizedAsset);
    setUploading(true);
    setError('');
    try {
      const ok = await attachPhoto(itemId, normalizedAsset);
      if (ok === true) {
        setSelectedAsset(null);
        const hasGrade = !!normalizeGrade(saved.status);
        Alert.alert(
          hasGrade ? 'Photo uploaded' : 'Photo uploaded, not linked yet',
          hasGrade
            ? 'The evidence is attached to this item on the server.'
            : 'The photo is on the server. It will be linked to this checklist item when you save a grade.'
        );
      } else if (ok === 'unlinked') {
        setSelectedAsset(null);
        Alert.alert(
          'Photo uploaded, not linked yet',
          'The server has the photo, but it is not saved to this checklist item until a grade is saved.'
        );
      } else if (ok === 'pending') {
        setSelectedAsset(null);
        Alert.alert(
          'Photo queued on this device',
          'The photo has not been saved on the server yet. It will sync when a connection is available.'
        );
      }
    } catch (e) {
      console.error('Photo evidence upload failed:', e);
      setError((e && e.message) || 'The photo could not be uploaded. Check the connection and try again.');
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  }

  async function pickImage() {
    if (readOnly) return;
    if (uploadingRef.current) return;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission needed', 'Allow photo library access to attach evidence.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (!res.canceled && res.assets && res.assets[0] && res.assets[0].uri) {
        await upload(res.assets[0]);
      }
    } catch (e) {
      console.error('Photo library selection failed:', e);
      setError((e && e.message) || 'The photo library could not be opened.');
    }
  }

  async function takePhoto() {
    if (readOnly) return;
    if (uploadingRef.current) return;
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission needed', 'Allow camera access to capture evidence.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({ quality: 0.7 });
      if (!res.canceled && res.assets && res.assets[0] && res.assets[0].uri) {
        await upload(res.assets[0]);
      }
    } catch (e) {
      console.error('Camera capture failed:', e);
      setError((e && e.message) || 'The camera could not be opened.');
    }
  }

  if (!item) {
    return (
      <View style={styles.root}>
        <AppBar title="Photo Evidence" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Text style={styles.centerText}>That checklist item is not part of this inspection any more.</Text>
          <Button title="Go back" onPress={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  const grade = normalizeGrade(saved.status);

  return (
    <View style={styles.root}>
      <AppBar title="Photo Evidence" onBack={() => navigation.goBack()} />
      <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Header title={item.name} subtitle={item.detail || item.sectionName} />
        {readOnly ? (
          <Text style={styles.errorText}>{readOnlyReason}</Text>
        ) : null}

        <View style={styles.rule}>
          <Text style={styles.ruleText}>
            A photo is expected for items graded RED. AMBER items may also carry a photo. GREEN items do not need one.
            {grade ? ` This item is marked ${grade}.` : ''}
          </Text>
        </View>

        {uploading ? (
          <View style={styles.uploading}>
            <ActivityIndicator color="#1879D6" />
            <Text style={styles.uploadingText}>Uploading to the server…</Text>
          </View>
        ) : null}

        {selectedAsset && preview ? (
          <Image source={photoSource(preview, token)} style={styles.preview} />
        ) : savedPhotos.length ? (
          <>
            {savedPhotos.map((uri, index) => (
              <Image
                key={`${uri}-${index}`}
                source={photoSource(uri, token)}
                style={styles.preview}
                accessibilityLabel={`Saved inspection evidence photo ${index + 1}`}
              />
            ))}
            {saved.pendingPhotoUri ? (
              <Text style={styles.uploadingText}>Photo evidence is saved on this device and waiting to upload when a connection is available.</Text>
            ) : saved.synced === false ? (
              <Text style={styles.uploadingText}>Photo evidence is waiting to be linked to a saved checklist answer.</Text>
            ) : (
              <Text style={styles.savedOk}>Saved on the server.</Text>
            )}
          </>
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No photo attached yet</Text>
          </View>
        )}

        {error || saved.error ? <Text style={styles.errorText}>{error || saved.error}</Text> : null}

        <Button title="Choose from Gallery" onPress={pickImage} loading={uploading} disabled={readOnly || uploading} />
        <Button title="Take Photo" variant="secondary" onPress={takePhoto} loading={uploading} disabled={readOnly || uploading} />
        {selectedAsset && (error || saved.error) && !uploading ? (
          <Button title="Retry upload" variant="secondary" onPress={() => upload(selectedAsset)} disabled={readOnly || uploading} />
        ) : null}
        <Button title="Done" variant="secondary" onPress={() => navigation.goBack()} disabled={uploading} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  container: { flex: 1, backgroundColor: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  centerText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: '#5B6B85', marginBottom: 8, textAlign: 'center', lineHeight: 20 },
  rule: { backgroundColor: '#E8F0FE', borderRadius: 10, padding: 12, marginBottom: 12 },
  ruleText: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: '#1B2A4A', lineHeight: 18 },
  uploading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  uploadingText: { fontFamily: FONT_FAMILY.bold, fontSize: 13, color: '#1879D6' },
  preview: { width: '100%', height: 240, borderRadius: 12, marginBottom: 8 },
  savedOk: { fontFamily: FONT_FAMILY.bold, fontSize: 12, color: '#15803D', marginBottom: 8, textAlign: 'center' },
  errorText: { fontFamily: FONT_FAMILY.bold, fontSize: 12.5, color: '#E5484D', marginBottom: 10, textAlign: 'center' },
  empty: { height: 160, borderRadius: 12, backgroundColor: '#F4F7FF', borderWidth: 1, borderColor: '#D6E2FF', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  emptyText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: '#5B6B85' },
});
