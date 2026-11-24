import React, { useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Dimensions,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import AppStatusBar from '../components/AppStatusBar';
import Input from '../components/Input';
import Button from '../components/Button';
import { Images } from '../services/images';
import { loginApi } from '../services/api';
import { saveToken } from '../services/storage';
import { useInspection } from '../services/InspectionContext';
import { FONT_FAMILY } from '../theme/typography';

const { width: SCREEN_W } = Dimensions.get('window');
const BLUE = '#1879D6';
// login_waves.png is 941x467 — band keeps exact aspect, never stretched.
const BAND_H = Math.round((SCREEN_W * 467) / 941);
// Basic shape check only; the server is the source of truth for credentials.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function LoginScreen({ navigation }) {
  const { setToken, setInspector, authRestoreError, setAuthRestoreError } = useInspection();
  const { width } = useWindowDimensions();
  const logoSize = Math.min(180, Math.max(0, width - 48));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState('');
  const [signedIn, setSignedIn] = useState(false);

  async function handleLogin() {
    const e = {};
    const cleanEmail = email.trim();
    if (!cleanEmail) e.email = 'Email is required.';
    else if (!EMAIL_RE.test(cleanEmail)) e.email = 'Enter a valid email address.';
    if (!password) e.password = 'Password is required.';
    setErrors(e);
    setApiError('');
    setSignedIn(false);
    if (Object.keys(e).length > 0) return;

    setLoading(true);
    try {
      // POST /api/v1/auth/login  { email, password } -> { accessToken, user }
      const res = await loginApi(cleanEmail, password);
      await saveToken(res.token);
      setToken(res.token);
      setInspector(res.inspector);
      setAuthRestoreError('');
      setSignedIn(true);
      navigation.replace('Main');
    } catch (err) {
      // Stay on this screen and surface the API/network error.
      setApiError(err.message || 'Login failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <AppStatusBar style="dark" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
      >
        {/* Single local ocean illustration, bottom empty area only, behind content */}
        <Image source={Images.loginWaves} style={styles.band} resizeMode="cover" />

        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <View style={styles.brandBlock}>
            <Image
              source={Images.shipLogo}
              style={[styles.logo, { width: logoSize, height: logoSize }]}
              resizeMode="contain"
              accessibilityLabel="SHIP official logo"
            />
            <Text style={styles.brandName}>SHIP</Text>
            <Text style={styles.brandSubtitle}>Ship Inspection Platform</Text>
          </View>
          <Text style={styles.title}>Login</Text>
          <Text style={styles.subtitle}>Access your ship inspection dashboard securely.</Text>

          <Input
            label="Email"
            placeholder="you@company.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
            value={email}
            onChangeText={setEmail}
            error={errors.email}
            left={<Feather name="mail" size={20} color="#5B9BD5" />}
          />
          <Input
            label="Password"
            placeholder="Enter password"
            secureTextEntry={!showPw}
            value={password}
            onChangeText={setPassword}
            error={errors.password}
            left={<Feather name="lock" size={20} color="#5B9BD5" />}
            right={
              <TouchableOpacity onPress={() => setShowPw((s) => !s)} hitSlop={12}>
                <Feather name={showPw ? 'eye' : 'eye-off'} size={20} color="#8A94A8" />
              </TouchableOpacity>
            }
          />
          {signedIn ? (
            <View style={styles.okBox}>
              <Feather name="check-circle" size={15} color="#16A34A" />
              <Text style={styles.okText}>Signed in — loading your dashboard…</Text>
            </View>
          ) : null}
          {apiError || authRestoreError ? (
            <Text style={styles.apiError}>{apiError || authRestoreError}</Text>
          ) : null}
          <Button
            title="Login"
            onPress={handleLogin}
            loading={loading}
            style={styles.loginBtn}
            textStyle={styles.loginText}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#fff' },
  flex: { flex: 1 },
  band: { position: 'absolute', left: 0, right: 0, bottom: 0, width: SCREEN_W, height: BAND_H },
  container: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 12, paddingBottom: BAND_H + 24 },
  brandBlock: { alignItems: 'center', marginBottom: 10 },
  logo: { alignSelf: 'center', marginBottom: 2 },
  brandName: { fontFamily: FONT_FAMILY.extraBold, fontSize: 24, color: BLUE, letterSpacing: 0.6, textAlign: 'center' },
  brandSubtitle: { fontFamily: FONT_FAMILY.medium, fontSize: 13.5, color: '#12233F', marginTop: 2, textAlign: 'center' },
  title: { fontFamily: FONT_FAMILY.extraBold, fontSize: 30, color: BLUE, textAlign: 'center' },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 15, color: '#6B7A90', textAlign: 'center', marginTop: 6, marginBottom: 20 },
  apiError: { fontFamily: FONT_FAMILY.medium, color: '#E5484D', fontSize: 13, marginVertical: 6, textAlign: 'center' },
  okBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginVertical: 6 },
  okText: { fontFamily: FONT_FAMILY.semiBold, color: '#16A34A', fontSize: 13, marginLeft: 6 },
  loginBtn: { backgroundColor: BLUE, borderRadius: 16, paddingVertical: 16, marginTop: 18 },
  loginText: { fontFamily: FONT_FAMILY.bold, fontSize: 19 },
});
