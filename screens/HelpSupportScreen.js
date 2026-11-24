import React, { useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Share,
  Platform,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import Button from '../components/Button';
import appConfig from '../app.json';
import { Images } from '../services/images';
import { API_BASE_URL, probeServerApi } from '../services/api';
import { useInspection } from '../services/InspectionContext';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const CARD_BORDER = '#D6E2FF';

const FAQS = [
  {
    q: 'How do I verify a vessel document?',
    a: 'Open Documents from the dashboard, tap the document, check the preview, then choose Verify, Reject or Request Correction. Reject and Request Correction require a reason. Verified or rejected documents show who decided, when, and why.',
  },
  {
    q: 'Why can I not open or download a document file?',
    a: 'Images are shown inside the app (tap the preview to enlarge). PDFs and other file types are downloaded with your own secure token and then handed to your device through the share sheet with the "Open PDF" / "Open file" button, where you can read or save them. If the device has no app for that file type, the app says so. The "Secure download check" only confirms the server accepts your access and reports the file type and size.',
  },
  {
    q: 'Why can I not reach the server?',
    a: 'Three things must be true: the backend must be running on its server, this device must be on the same Wi-Fi, and the backend address shown under App Information must match that server. Tap "Test connection" above Contact Support to see whether the server answers right now.',
  },
  {
    q: 'Can I change my email address?',
    a: 'Not from the app. The server only lets you edit your name, phone and postal address, so the email field is read-only in Edit Profile. Ask an administrator to change your email.',
  },
  {
    q: 'What do the document statuses mean?',
    a: 'Pending Review and Under Review mean a decision is still due. Verified means an inspector accepted it. Rejected means it was refused. Requires Correction means it was sent back for a new version.',
  },
  {
    q: 'A password change did not work.',
    a: 'You must enter your current password correctly, and the new password must be at least 8 characters. If the server refuses the change, your account may not be permitted to change it and an administrator must help.',
  },
];

export default function HelpSupportScreen({ navigation }) {
  const { inspector } = useInspection();
  const [open, setOpen] = useState(null);
  const [probe, setProbe] = useState(null);

  const version = (appConfig && appConfig.expo && appConfig.expo.version) || '1.0.0';
  const appName = (appConfig && appConfig.expo && appConfig.expo.name) || 'Ship Inspection Platform';

  async function testConnection() {
    setProbe('testing');
    const result = await probeServerApi();
    setProbe(result);
  }

  async function shareDiagnostics() {
    const lines = [
      'SHIP Platform — support information',
      `App: ${appName} v${version}`,
      `Platform: ${Platform.OS} ${Platform.Version}`,
      `Backend: ${API_BASE_URL}`,
      `Signed in as: ${inspector?.email || 'unknown'}`,
      `Role: ${inspector?.role || 'unknown'}`,
      `User ID: ${inspector?.id != null ? inspector.id : 'unknown'}`,
    ];
    try {
      await Share.share({ message: lines.join('\n') });
    } catch {
      // Sharing was dismissed or unavailable; nothing to recover.
    }
  }

  return (
    <View style={styles.flex}>
      <AppBar title="Help & Support" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <View style={styles.heroIcon}>
            <Image
              source={Images.shipLogo}
              style={styles.heroLogo}
              resizeMode="contain"
              accessibilityLabel="SHIP official logo"
            />
          </View>
          <Text style={styles.heroTitle}>How can we help?</Text>
          <Text style={styles.heroText}>
            Quick answers about inspections and documents, plus a way to send your app details to support.
          </Text>
        </View>

        <Text style={styles.sectionTitle}>Frequently Asked Questions</Text>
        <View style={styles.card}>
          {FAQS.map((f, i) => {
            const isOpen = open === i;
            return (
              <View key={f.q}>
                {i > 0 ? <View style={styles.divider} /> : null}
                <TouchableOpacity
                  style={styles.faqRow}
                  onPress={() => setOpen(isOpen ? null : i)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={f.q}
                >
                  <Text style={styles.faqQ}>{f.q}</Text>
                  <Feather name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color="#8A94A8" />
                </TouchableOpacity>
                {isOpen ? <Text style={styles.faqA}>{f.a}</Text> : null}
              </View>
            );
          })}
        </View>

        <Text style={styles.sectionTitle}>App Information</Text>
        <View style={styles.card}>
          <InfoRow icon="package" label="App" value={`${appName} v${version}`} />
          <View style={styles.divider} />
          <InfoRow icon="smartphone" label="Platform" value={`${Platform.OS} ${Platform.Version}`} />
          <View style={styles.divider} />
          <InfoRow icon="server" label="Backend" value={API_BASE_URL} />
          <View style={styles.divider} />
          <InfoRow icon="user" label="Signed in as" value={inspector?.email || '—'} />
        </View>

        <TouchableOpacity
          style={styles.testBtn}
          onPress={testConnection}
          disabled={probe === 'testing'}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Test the connection to the backend server"
        >
          {probe === 'testing' ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <>
              <Feather name="wifi" size={16} color="#FFFFFF" />
              <Text style={styles.testBtnText}>Test connection</Text>
            </>
          )}
        </TouchableOpacity>
        {probe && probe !== 'testing' ? (
          <View style={[styles.probeBox, probe.reachable ? styles.probeOk : styles.probeBad]}>
            <Feather
              name={probe.reachable ? 'check-circle' : 'alert-triangle'}
              size={15}
              color={probe.reachable ? '#16A34A' : '#E5484D'}
            />
            <Text style={[styles.probeText, probe.reachable ? styles.probeTextOk : styles.probeTextBad]}>
              {probe.reachable
                ? `Server reachable (HTTP ${probe.status}). Sign-in should work if your details are correct.`
                : probe.timedOut
                ? `No response from ${probe.url}. The server may be starting up or unreachable.`
                : `Cannot reach ${probe.url}. Check that the backend is running and that this device is on the same Wi-Fi.`}
            </Text>
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>Contact Support</Text>
        <View style={styles.contactCard}>
          <Feather name="send" size={18} color={BLUE} />
          <Text style={styles.contactText}>
            Send your app and connection details to your operations administrator so they can help faster.
          </Text>
        </View>
        <Button title="Share Support Information" onPress={shareDiagnostics} style={styles.shareBtn} />

        <Text style={styles.footer}>
          Ship Inspection Platform · This screen is built into the app and does not need a connection.
        </Text>
      </ScrollView>
    </View>
  );
}

function InfoRow({ icon, label, value }) {
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIcon}>
        <Feather name={icon} size={16} color={BLUE} />
      </View>
      <View style={styles.infoText}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue} numberOfLines={2}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#FFFFFF' },
  content: { padding: 16, paddingBottom: 32 },

  hero: {
    backgroundColor: '#0B5CFF',
    borderRadius: 16,
    padding: 18,
    alignItems: 'center',
  },
  heroIcon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
    padding: 4,
  },
  heroLogo: {
    width: 54,
    height: 54,
  },
  heroTitle: { fontFamily: FONT_FAMILY.extraBold, color: '#FFFFFF', fontSize: 19 },
  heroText: { fontFamily: FONT_FAMILY.regular, color: '#DCE7FF', fontSize: 13, textAlign: 'center', lineHeight: 19, marginTop: 6, maxWidth: 300 },

  sectionTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 15, color: NAVY, marginTop: 22, marginBottom: 8 },

  card: {
    backgroundColor: '#F7F9FF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 14,
  },
  divider: { height: 1, backgroundColor: '#E9EFFA' },

  faqRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  faqQ: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 14, color: NAVY, marginRight: 10 },
  faqA: { fontFamily: FONT_FAMILY.regular, fontSize: 13, color: GRAY, lineHeight: 20, paddingBottom: 14 },

  infoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  infoIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E8F0FE',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  infoText: { flex: 1 },
  infoLabel: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY },
  infoValue: { fontFamily: FONT_FAMILY.semiBold, fontSize: 14, color: NAVY, marginTop: 1 },

  contactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EEF4FF',
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 12,
    padding: 12,
  },
  contactText: { flex: 1, fontFamily: FONT_FAMILY.regular, color: '#2B4A7A', fontSize: 13, lineHeight: 19, marginLeft: 10 },

  shareBtn: { backgroundColor: BLUE, marginTop: 12 },

  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: NAVY,
    borderRadius: 12,
    paddingVertical: 12,
    marginTop: 12,
  },
  testBtnText: { fontFamily: FONT_FAMILY.extraBold, color: '#FFFFFF', fontSize: 13.5 },
  probeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginTop: 10,
  },
  probeOk: { backgroundColor: '#EDFBF1', borderColor: '#BBE9C9' },
  probeBad: { backgroundColor: '#FEF1F1', borderColor: '#F5C6C7' },
  probeText: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 18 },
  probeTextOk: { color: '#15803D' },
  probeTextBad: { color: '#B42318' },

  footer: { fontFamily: FONT_FAMILY.regular, fontSize: 11, color: '#8A94A8', textAlign: 'center', marginTop: 22, lineHeight: 16 },
});
