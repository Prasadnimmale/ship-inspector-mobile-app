import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { FONT_FAMILY } from '../theme/typography';
import AppBar from './AppBar';

export { AppBar };

export default function Header({ title, subtitle }) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.sub}>{subtitle}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginVertical: 10 },
  title: { fontFamily: FONT_FAMILY.extraBold, fontSize: 20, color: '#12233F' },
  sub: { fontFamily: FONT_FAMILY.regular, fontSize: 14, color: '#5B6B85', marginTop: 2 },
});
