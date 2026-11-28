import React, { useEffect, useState } from 'react';
import { View, Text, Image, StyleSheet, useWindowDimensions } from 'react-native';
import * as ExpoSplashScreen from 'expo-splash-screen';
import AppStatusBar from '../components/AppStatusBar';
import { useInspection } from '../services/InspectionContext';
import { FONT_FAMILY } from '../theme/typography';

const SPLASH_LOGO = require('../assets/images/ship-logo.png');

export default function SplashScreen({ navigation }) {
  // authReady becomes true once the stored token has been read and published, so
  // a signed-in cold start lands on the dashboard and a signed-out one on login.
  const { token, authReady } = useInspection();
  const { width } = useWindowDimensions();
  const logoSize = Math.min(176, Math.max(130, Math.round(width * 0.45)));
  const [imageReady, setImageReady] = useState(false);

  useEffect(() => {
    ExpoSplashScreen.hideAsync().catch(() => {});
    // Safety fallback so navigation never blocks if image callback is delayed.
    const fallback = setTimeout(() => setImageReady(true), 1200);
    return () => clearTimeout(fallback);
  }, []);

  useEffect(() => {
    if (!authReady || !imageReady) return;
    const t = setTimeout(() => {
      navigation.replace(token ? 'Main' : 'Login');
    }, 900);
    return () => clearTimeout(t);
  }, [authReady, imageReady, token, navigation]);

  return (
    <View style={styles.container}>
      <AppStatusBar style="dark" />
      <Image
        source={SPLASH_LOGO}
        style={{ width: logoSize, height: logoSize }}
        resizeMode="contain"
        fadeDuration={0}
        onLoad={() => setImageReady(true)}
        onError={() => setImageReady(true)}
        accessibilityLabel="SHIP official logo"
      />
      <Text style={styles.title}>Ship Inspection Platform</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: FONT_FAMILY.extraBold, color: '#12233F', fontSize: 24, marginTop: 12, textAlign: 'center' },
});
