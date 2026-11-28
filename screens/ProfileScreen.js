import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import AppBar from '../components/AppBar';
import { Images } from '../services/images';
import { useInspection } from '../services/InspectionContext';
import { fetchNotificationsApi, countUnreadNotifications, fetchAccountApi } from '../services/api';
import { FONT_FAMILY } from '../theme/typography';

const NAVY = '#12233F';
const GRAY = '#5B6B85';
const BLUE = '#1879D6';
const BORDER = '#E3EAFB';
const CARD_BG = '#F4F7FF';
const CARD_BORDER = '#D6E2FF';

// Account settings entries. Every row opens a real screen backed by the
// account endpoints in services/api.js.
const SETTINGS = [
  { key: 'edit', icon: 'edit-2', label: 'Edit Profile', route: 'EditProfile' },
  { key: 'password', icon: 'lock', label: 'Change Password', route: 'ChangePassword' },
  { key: 'notifications', icon: 'bell', label: 'Notifications', route: 'Notifications' },
  { key: 'help', icon: 'help-circle', label: 'Help & Support', route: 'HelpSupport' },
];

export default function ProfileScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { inspector, signOut, token } = useInspection();
  const [unread, setUnread] = useState(0);
  // The full account record behind GET /auth/profile. It carries the address
  // fields that the lightweight `inspector` object does not, so the profile
  // card can show the real location the backend holds.
  const [account, setAccount] = useState(null);

  // Keep the Notifications row badge in step with the backend while this tab is
  // in front (it stays mounted, so a focus effect is the right trigger).
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        if (!token) return;
        try {
          const list = await fetchNotificationsApi(token);
          if (!cancelled) setUnread(countUnreadNotifications(list));
        } catch {
          if (!cancelled) setUnread(0);
        }
        try {
          const user = await fetchAccountApi(token);
          if (!cancelled) setAccount(user);
        } catch {
          // Profile refresh failed; the fields already known stay visible.
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [token])
  );

  // Everything here comes from the authenticated user's own profile
  // (GET /auth/profile). A field the backend does not return is shown as
  // "Not available" rather than invented.
  const name = inspector?.name || 'Not available';
  const role = inspector?.role || 'Not available';
  const inspectorId = inspector?.id != null ? String(inspector.id) : 'Not available';
  const mobile = inspector?.mobile || 'Not available';
  const email = inspector?.email || 'Not available';
  // The backend has no "base port" field. The nearest real value is the postal
  // address on the account, so show that (or say it is not recorded).
  const location = [account?.city, account?.state, account?.country]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .join(', ');

  function confirmLogout() {
    Alert.alert('Log out', 'Are you sure you want to log out of SHIP?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Log Out',
        style: 'destructive',
        onPress: async () => {
          // Clears the stored session and best-effort POSTs /auth/logout.
          await signOut();
          navigation.replace('Login');
        },
      },
    ]);
  }

  function openSetting(item) {
    // Every entry now has a real screen behind it.
    if (!item.route) return;
    navigation.navigate(item.route);
  }

  return (
    <View style={styles.container}>
      <AppBar
        title="My Profile"
        showBack={false}
        rightIcon="bell"
        rightBadge={unread > 0 ? (unread > 99 ? '99+' : String(unread)) : null}
        onRightPress={() => navigation.navigate('Notifications')}
        rightAccessibilityLabel="Open notifications"
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: 120 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Avatar + identity */}
        <View style={styles.identity}>
          <View style={styles.avatarRing}>
            <Image
              source={Images.shipLogo}
              style={styles.avatarLogo}
              resizeMode="contain"
              accessibilityLabel="SHIP official logo"
            />
          </View>

          <Text style={styles.name} numberOfLines={1}>{name}</Text>
          <Text style={styles.role}>{role}</Text>

          <View style={styles.idBadge}>
            <Feather name="hash" size={12} color={BLUE} />
            <Text style={styles.idBadgeText}>{inspectorId}</Text>
          </View>
        </View>

        {/* Inspector information */}
        <View style={styles.card}>
          <InfoRow icon="smartphone" label="Mobile" value={mobile} />
          <View style={styles.divider} />
          <InfoRow icon="mail" label="Email" value={email} />
          <View style={styles.divider} />
          <InfoRow icon="map-pin" label="Location" value={location || 'Not available'} />
        </View>

        {/* Account settings */}
        <Text style={styles.sectionTitle}>Account Settings</Text>
        <View style={styles.card}>
          {SETTINGS.map((item, index) => (
            <View key={item.key}>
              {index > 0 ? <View style={styles.divider} /> : null}
              <TouchableOpacity
                style={styles.settingRow}
                onPress={() => openSetting(item)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={
                  item.key === 'notifications' && unread > 0
                    ? `${item.label}, ${unread} unread`
                    : item.label
                }
              >
                <View style={styles.settingIcon}>
                  <Feather name={item.icon} size={17} color={BLUE} />
                </View>
                <Text style={styles.settingLabel}>{item.label}</Text>
                {item.key === 'notifications' && unread > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
                  </View>
                ) : null}
                <Feather name="chevron-right" size={20} color="#B4BECD" />
              </TouchableOpacity>
            </View>
          ))}
        </View>

        {/* Logout */}
        <TouchableOpacity
          style={styles.logout}
          onPress={confirmLogout}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Log out"
        >
          <Feather name="log-out" size={18} color="#E5484D" />
          <Text style={styles.logoutText}>Log Out</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

function InfoRow({ icon, label, value }) {
  return (
    <View style={styles.infoRow}>
      <View style={styles.infoIcon}>
        <Feather name={icon} size={17} color={BLUE} />
      </View>
      <View style={styles.infoText}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text style={styles.infoValue} numberOfLines={2}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  scroll: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 20 },

  identity: { alignItems: 'center' },
  avatarRing: {
    width: 116,
    height: 116,
    borderRadius: 58,
    borderWidth: 3,
    borderColor: '#BFD4FF',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  avatarLogo: {
    width: 96,
    height: 96,
  },

  name: { fontFamily: FONT_FAMILY.extraBold, fontSize: 22, color: NAVY, marginTop: 14, textAlign: 'center' },
  role: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: GRAY, marginTop: 2 },
  idBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F0FE',
    borderWidth: 1,
    borderColor: CARD_BORDER,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 8,
  },
  idBadgeText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, color: BLUE, marginLeft: 4 },

  card: {
    backgroundColor: CARD_BG,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 14,
    marginTop: 18,
  },
  divider: { height: 1, backgroundColor: BORDER },

  infoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  infoIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#E8F0FE',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  infoText: { flex: 1 },
  infoLabel: { fontFamily: FONT_FAMILY.regular, fontSize: 12, color: GRAY },
  infoValue: { fontFamily: FONT_FAMILY.semiBold, fontSize: 15, color: NAVY, marginTop: 1 },

  sectionTitle: { fontFamily: FONT_FAMILY.extraBold, fontSize: 15, color: NAVY, marginTop: 22, marginBottom: 2 },

  settingRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  settingIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E8F0FE',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  settingLabel: { flex: 1, fontFamily: FONT_FAMILY.semiBold, fontSize: 15, color: NAVY },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    marginRight: 6,
  },
  badgeText: { fontFamily: FONT_FAMILY.extraBold, color: '#FFFFFF', fontSize: 11 },

  logout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF1F1',
    borderWidth: 1,
    borderColor: '#FFD2D2',
    borderRadius: 12,
    paddingVertical: 14,
    marginTop: 24,
  },
  logoutText: { fontFamily: FONT_FAMILY.bold, fontSize: 16, color: '#E5484D', marginLeft: 8 },
});
