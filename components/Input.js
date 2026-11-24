import React from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { FONT_FAMILY } from '../theme/typography';

export default function Input({ label, error, left, right, inputStyle, ...props }) {
  return (
    <View style={styles.wrap}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={[styles.box, error && styles.boxError]}>
        {left ? <View style={styles.side}>{left}</View> : null}
        <TextInput
          style={[styles.input, inputStyle]}
          placeholderTextColor="#9AA3B2"
          {...props}
        />
        {right ? <View style={styles.side}>{right}</View> : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginVertical: 6 },
  label: { fontFamily: FONT_FAMILY.semiBold, fontSize: 14, color: '#1B2A4A', marginBottom: 6 },
  box: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D6E2FF', borderRadius: 14, paddingHorizontal: 12 },
  boxError: { borderColor: '#E5484D', backgroundColor: '#FFF5F5' },
  input: { flex: 1, fontFamily: FONT_FAMILY.regular, paddingVertical: 13, fontSize: 16, color: '#111' },
  error: { fontFamily: FONT_FAMILY.medium, color: '#E5484D', fontSize: 12, marginTop: 4 },
});
