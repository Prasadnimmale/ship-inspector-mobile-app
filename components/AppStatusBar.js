import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { useIsFocused } from '@react-navigation/native';

/**
 * Focus-aware status bar.
 *
 * Defaults to `style="light"` across all screens to match the standardized
 * global AppBar (#12233F background with white icons and titles).
 */
export default function AppStatusBar({ style = 'light' }) {
  const isFocused = useIsFocused();
  if (!isFocused) return null;
  return <StatusBar style={style} />;
}
