import React from 'react';
import { TouchableOpacity, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { FONT_FAMILY } from '../theme/typography';

export default function Button({ title, onPress, loading, disabled, variant = 'primary', style, textStyle }) {
  return (
    <TouchableOpacity
      style={[styles.base, variant === 'primary' ? styles.primary : styles.secondary, disabled && styles.disabled, style]}
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.8}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? '#fff' : '#0B5CFF'} />
      ) : (
        <Text style={[variant === 'primary' ? styles.primaryText : styles.secondaryText, textStyle]}>{title}</Text>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginVertical: 6 },
  primary: { backgroundColor: '#0B5CFF' },
  secondary: { backgroundColor: '#E8F0FE', borderWidth: 1, borderColor: '#BFD4FF' },
  disabled: { opacity: 0.6 },
  primaryText: { fontFamily: FONT_FAMILY.bold, color: '#fff', fontSize: 16 },
  secondaryText: { fontFamily: FONT_FAMILY.bold, color: '#0B5CFF', fontSize: 15 },
});
