import { StatusBar } from 'expo-status-bar';
import { registerRootComponent } from 'expo';
import { Asset } from 'expo-asset';
import { useFonts } from 'expo-font';
import * as ExpoSplashScreen from 'expo-splash-screen';
import React, { useEffect, useState } from 'react';
import { InspectionProvider } from './services/InspectionContext';
import AppNavigator from './navigation/AppNavigator';
import { FONT_ASSETS, applyGlobalTypography } from './theme/typography';

// Keep the native splash screen visible while Plus Jakarta Sans fonts and logo assets load.
ExpoSplashScreen.preventAutoHideAsync().catch(() => {});

// Apply Plus Jakarta Sans as the global default font family for Text and TextInput.
applyGlobalTypography();

export default function App() {
  const [fontsLoaded, fontError] = useFonts(FONT_ASSETS);
  const [assetsLoaded, setAssetsLoaded] = useState(false);

  useEffect(() => {
    Asset.loadAsync([
      require('./assets/images/ship-logo.png'),
      require('./assets/images/logo.png'),
    ])
      .catch(() => {})
      .finally(() => setAssetsLoaded(true));
  }, []);

  useEffect(() => {
    if ((fontsLoaded || fontError) && assetsLoaded) {
      applyGlobalTypography();
      ExpoSplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError, assetsLoaded]);

  if ((!fontsLoaded && !fontError) || !assetsLoaded) {
    return null;
  }

  return (
    <InspectionProvider>
      <StatusBar style="light" />
      <AppNavigator />
    </InspectionProvider>
  );
}

// Registers the 'main' app entry with React Native.
// Without this call nothing is registered and Expo Go shows
// "App entry not found... 'main' was not registered".
registerRootComponent(App);
