import React from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import AppStatusBar from './AppStatusBar';
import { Images } from '../services/images';
import { FONT_FAMILY } from '../theme/typography';

export const APP_BAR_BG = '#12233F';
export const APP_BAR_HEIGHT = 56;
export const APP_BAR_H_PADDING = 16;
export const APP_BAR_ICON_SIZE = 20;

/**
 * Standardized global App Bar / Header component used across every screen.
 *
 * Ensures identical:
 *   - Background color (#12233F)
 *   - Header height (56dp + top safe-area inset)
 *   - Left & right horizontal padding (16dp)
 *   - Back button design, icon size (20dp), and touch target (40x40dp)
 *   - Title typography (Plus Jakarta Sans Bold 700, 18sp, centered)
 *   - Optional subtitle typography (Plus Jakarta Sans Medium 500, 11.5sp, centered)
 *   - Status bar styling (light icons on dark navy header)
 *   - Safe-area handling for Android status bar, iOS notch, and Dynamic Island
 */
export default function AppBar({
  title,
  subtitle,
  onBack,
  showBack,
  leftIcon,
  onLeftPress,
  leftAccessibilityLabel,
  leftElement,
  rightIcon,
  onRightPress,
  rightBadge,
  rightAccessibilityLabel,
  rightElement,
}) {
  const insets = useSafeAreaInsets();
  let navigation = null;
  try {
    navigation = useNavigation();
  } catch {
    navigation = null;
  }

  const canGoBack = Boolean(onBack) || Boolean(navigation && typeof navigation.canGoBack === 'function' && navigation.canGoBack());
  const shouldShowBack = showBack !== undefined ? Boolean(showBack) : canGoBack;

  function handleBack() {
    if (typeof onBack === 'function') {
      onBack();
      return;
    }
    if (navigation && typeof navigation.goBack === 'function' && navigation.canGoBack()) {
      navigation.goBack();
    }
  }

  return (
    <View style={[styles.safeWrap, { paddingTop: insets.top }]}>
      <AppStatusBar style="light" />
      <View style={styles.bar}>
        {/* Left slot (40x40) */}
        <View style={styles.sideSlot}>
          {shouldShowBack ? (
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={handleBack}
              activeOpacity={0.75}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel="Go back"
            >
              <Feather name="arrow-left" size={APP_BAR_ICON_SIZE} color="#FFFFFF" />
            </TouchableOpacity>
          ) : leftElement ? (
            leftElement
          ) : leftIcon ? (
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={onLeftPress}
              disabled={!onLeftPress}
              activeOpacity={onLeftPress ? 0.75 : 1}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole={onLeftPress ? 'button' : 'image'}
              accessibilityLabel={leftAccessibilityLabel || title}
            >
              <Feather name={leftIcon} size={APP_BAR_ICON_SIZE} color="#FFFFFF" />
            </TouchableOpacity>
          ) : (
            <View style={styles.logoBadge}>
              <Image
                source={Images.shipLogo}
                style={styles.logoImg}
                resizeMode="contain"
                accessibilityLabel="SHIP official logo"
              />
            </View>
          )}
        </View>

        {/* Center title slot */}
        <View style={styles.titleContainer}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={styles.subtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>

        {/* Right slot (40x40) */}
        <View style={[styles.sideSlot, styles.rightSlot]}>
          {rightElement ? (
            rightElement
          ) : rightIcon ? (
            <TouchableOpacity
              style={styles.iconBtn}
              onPress={onRightPress}
              disabled={!onRightPress}
              activeOpacity={0.75}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel={rightAccessibilityLabel || 'Header action'}
            >
              <Feather name={rightIcon} size={APP_BAR_ICON_SIZE} color="#FFFFFF" />
              {rightBadge ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText} numberOfLines={1}>
                    {rightBadge}
                  </Text>
                </View>
              ) : null}
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safeWrap: {
    backgroundColor: APP_BAR_BG,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
    zIndex: 10,
  },
  bar: {
    height: APP_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: APP_BAR_H_PADDING,
  },
  sideSlot: {
    width: 40,
    height: 40,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  rightSlot: {
    alignItems: 'flex-end',
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  logoImg: {
    width: 34,
    height: 34,
  },
  titleContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 18,
    lineHeight: 23,
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  subtitle: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11.5,
    lineHeight: 15,
    color: '#C6D4EA',
    textAlign: 'center',
    marginTop: 1,
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    fontFamily: FONT_FAMILY.extraBold,
    fontSize: 9.5,
    color: '#FFFFFF',
  },
});

