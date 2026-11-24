import React from 'react';
import { View, StyleSheet } from 'react-native';

/**
 * Simple progress bar.
 *
 * Backwards compatible: existing call sites use <ProgressBar value total /> and
 * keep the original blue fill. Screens that need to encode state (e.g. the
 * Inspection Categories screen: grey / blue / green) can pass color, trackColor
 * and height.
 */
export default function ProgressBar({ value, total, color = '#0B5CFF', trackColor = '#E8F0FE', height = 10, style }) {
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((value / total) * 100))) : 0;
  const radius = height / 2;
  return (
    <View style={[styles.track, { height, borderRadius: radius, backgroundColor: trackColor }, style]}>
      <View style={[styles.fill, { width: `${pct}%`, borderRadius: radius, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { overflow: 'hidden' },
  fill: { height: '100%' },
});
