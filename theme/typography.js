import React from 'react';
import { Text, TextInput, StyleSheet } from 'react-native';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
  PlusJakartaSans_400Regular_Italic,
  PlusJakartaSans_500Medium_Italic,
  PlusJakartaSans_600SemiBold_Italic,
  PlusJakartaSans_700Bold_Italic,
  PlusJakartaSans_800ExtraBold_Italic,
} from '@expo-google-fonts/plus-jakarta-sans';

/**
 * Centralized Plus Jakarta Sans font family names.
 *
 * Weights loaded across the entire SHIP mobile application:
 *   - Regular:   400
 *   - Medium:    500
 *   - SemiBold:  600
 *   - Bold:      700
 *   - ExtraBold: 800
 */
export const FONT_FAMILY = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semiBold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extraBold: 'PlusJakartaSans_800ExtraBold',
  regularItalic: 'PlusJakartaSans_400Regular_Italic',
  mediumItalic: 'PlusJakartaSans_500Medium_Italic',
  semiBoldItalic: 'PlusJakartaSans_600SemiBold_Italic',
  boldItalic: 'PlusJakartaSans_700Bold_Italic',
  extraBoldItalic: 'PlusJakartaSans_800ExtraBold_Italic',
};

export const FONT_WEIGHT = {
  regular: '400',
  medium: '500',
  semiBold: '600',
  bold: '700',
  extraBold: '800',
};

/**
 * Font asset map passed to `useFonts(FONT_ASSETS)` in App.js.
 */
export const FONT_ASSETS = {
  [FONT_FAMILY.regular]: PlusJakartaSans_400Regular,
  [FONT_FAMILY.medium]: PlusJakartaSans_500Medium,
  [FONT_FAMILY.semiBold]: PlusJakartaSans_600SemiBold,
  [FONT_FAMILY.bold]: PlusJakartaSans_700Bold,
  [FONT_FAMILY.extraBold]: PlusJakartaSans_800ExtraBold,
  [FONT_FAMILY.regularItalic]: PlusJakartaSans_400Regular_Italic,
  [FONT_FAMILY.mediumItalic]: PlusJakartaSans_500Medium_Italic,
  [FONT_FAMILY.semiBoldItalic]: PlusJakartaSans_600SemiBold_Italic,
  [FONT_FAMILY.boldItalic]: PlusJakartaSans_700Bold_Italic,
  [FONT_FAMILY.extraBoldItalic]: PlusJakartaSans_800ExtraBold_Italic,
  PlusJakartaSans: PlusJakartaSans_400Regular,
};

/**
 * Resolves a numeric or keyword fontWeight + fontStyle to the exact
 * Plus Jakarta Sans font family asset name.
 */
export function resolveFontFamily(weight = '400', fontStyle = 'normal') {
  const isItalic = fontStyle === 'italic';
  const normalized = String(weight || '400').trim().toLowerCase();

  if (normalized === '800' || normalized === '900' || normalized === 'extrabold' || normalized === 'heavy') {
    return isItalic ? FONT_FAMILY.extraBoldItalic : FONT_FAMILY.extraBold;
  }
  if (normalized === '700' || normalized === 'bold') {
    return isItalic ? FONT_FAMILY.boldItalic : FONT_FAMILY.bold;
  }
  if (normalized === '600' || normalized === 'semibold' || normalized === 'demibold') {
    return isItalic ? FONT_FAMILY.semiBoldItalic : FONT_FAMILY.semiBold;
  }
  if (normalized === '500' || normalized === 'medium') {
    return isItalic ? FONT_FAMILY.mediumItalic : FONT_FAMILY.medium;
  }
  return isItalic ? FONT_FAMILY.regularItalic : FONT_FAMILY.regular;
}

/**
 * Reusable typography presets using Plus Jakarta Sans.
 */
export const TYPOGRAPHY = {
  appBarTitle: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 18,
    lineHeight: 24,
    letterSpacing: 0.2,
  },
  appBarSubtitle: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11.5,
    lineHeight: 15,
  },
  h1: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 24,
    lineHeight: 30,
  },
  h2: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 20,
    lineHeight: 26,
  },
  h3: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 17,
    lineHeight: 22,
  },
  sectionTitle: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0.2,
  },
  bodyLarge: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 16,
    lineHeight: 22,
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  bodyMedium: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 14,
    lineHeight: 20,
  },
  bodySemiBold: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 14,
    lineHeight: 20,
  },
  bodyBold: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
    lineHeight: 20,
  },
  label: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 14,
    lineHeight: 19,
  },
  buttonPrimary: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 16,
    lineHeight: 22,
  },
  buttonSecondary: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 15,
    lineHeight: 20,
  },
  caption: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
    lineHeight: 17,
  },
  captionMedium: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
    lineHeight: 17,
  },
  captionSemiBold: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 12,
    lineHeight: 17,
  },
  captionBold: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
    lineHeight: 17,
  },
  badge: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 11,
    lineHeight: 15,
  },
  tabLabel: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 11,
    lineHeight: 14,
  },
};

const KNOWN_JAKARTA_FAMILIES = new Set(Object.values(FONT_FAMILY));

/**
 * Normalizes a React Native style (or array of styles) so that Plus Jakarta Sans
 * is always applied with the exact font file corresponding to `fontWeight` and
 * `fontStyle`, and removes raw `fontWeight` so Android never falls back to a
 * system font or applies synthetic bolding on top of the custom font file.
 */
export function normalizeTextStyle(style) {
  const flat = StyleSheet.flatten(style) || {};
  const existingFamily = flat.fontFamily;
  const isJakarta = existingFamily && KNOWN_JAKARTA_FAMILIES.has(existingFamily);

  const resolvedFamily = isJakarta
    ? existingFamily
    : resolveFontFamily(flat.fontWeight, flat.fontStyle);

  if (style == null) {
    return { fontFamily: resolvedFamily };
  }

  return [
    style,
    {
      fontFamily: resolvedFamily,
      fontWeight: undefined,
    },
  ];
}

let globalTypographyApplied = false;

/**
 * Installs a global default font wrapper on React Native's Text and TextInput
 * components so that every text node in the app (including nested Text nodes,
 * dynamic labels, and inputs) uses Plus Jakarta Sans without falling back to
 * system fonts.
 */
export function applyGlobalTypography() {
  if (globalTypographyApplied) return;
  globalTypographyApplied = true;

  if (Text && typeof Text.render === 'function') {
    const originalTextRender = Text.render;
    Text.render = function renderWithJakarta(props, ref) {
      const nextProps = {
        ...props,
        style: normalizeTextStyle(props && props.style),
      };
      return originalTextRender.call(this, nextProps, ref);
    };
  }

  if (TextInput && typeof TextInput.render === 'function') {
    const originalInputRender = TextInput.render;
    TextInput.render = function renderInputWithJakarta(props, ref) {
      const nextProps = {
        ...props,
        style: normalizeTextStyle(props && props.style),
      };
      return originalInputRender.call(this, nextProps, ref);
    };
  }
}

