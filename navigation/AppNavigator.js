import React from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { CurvedBottomBarExpo } from 'react-native-curved-bottom-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { FONT_FAMILY } from '../theme/typography';

import SplashScreen from '../screens/SplashScreen';
import LoginScreen from '../screens/LoginScreen';
import DashboardScreen from '../screens/DashboardScreen';
import InspectionDetailsScreen from '../screens/InspectionDetailsScreen';
import DocumentVerificationScreen from '../screens/DocumentVerificationScreen';
import DocumentReviewScreen from '../screens/DocumentReviewScreen';
import SectionChecklistScreen from '../screens/SectionChecklistScreen';
import CategoriesScreen from '../screens/CategoriesScreen';
import RemarksScreen from '../screens/RemarksScreen';
import PhotoEvidenceScreen from '../screens/PhotoEvidenceScreen';
import ReviewSubmitScreen from '../screens/ReviewSubmitScreen';
import StatusScreen from '../screens/StatusScreen';
import ReportDetailScreen from '../screens/ReportDetailScreen';
import ProfileScreen from '../screens/ProfileScreen';
import EditProfileScreen from '../screens/EditProfileScreen';
import ChangePasswordScreen from '../screens/ChangePasswordScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import DownloadsScreen from '../screens/DownloadsScreen';
import HelpSupportScreen from '../screens/HelpSupportScreen';
import ProjectVesselsScreen from '../screens/ProjectVesselsScreen';

const Stack = createNativeStackNavigator();

const TAB_META = {
  Dashboard: { icon: 'home', label: 'Home' },
  Categories: { icon: 'clipboard', label: 'Inspections' },
  Downloads: { icon: 'download', label: 'Downloads' },
  Status: { icon: 'file-text', label: 'Reports' },
  Profile: { icon: 'user', label: 'Profile' },
};

function MainTabs() {
  const insets = useSafeAreaInsets();

  const renderTabBar = ({ routeName, selectedTab, navigate }) => {
    const focused = routeName === selectedTab;
    const meta = TAB_META[routeName] || { icon: 'circle', label: routeName };
    const color = focused ? '#1879D6' : '#8A94A8';

    return (
      <TouchableOpacity
        onPress={() => navigate(routeName)}
        style={styles.tabbarItem}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={meta.label}
      >
        <Feather name={meta.icon} size={20} color={color} />
        <Text style={[styles.tabLabel, { color }]} numberOfLines={1}>
          {meta.label}
        </Text>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.mainTabsContainer, { paddingBottom: insets.bottom }]}>
      <CurvedBottomBarExpo.Navigator
        type="DOWN"
        style={styles.bottomBar}
        shadowStyle={styles.shadow}
        height={65}
        circleWidth={55}
        bgColor="#FFFFFF"
        borderColor="#DCE6F7"
        borderWidth={1}
        initialRouteName="Dashboard"
        borderTopLeftRight
        screenOptions={{ headerShown: false }}
        renderCircle={({ selectedTab, navigate }) => {
          const focused = selectedTab === 'Downloads';
          return (
            <Animated.View style={[styles.btnCircleUp, focused && styles.btnCircleUpActive]}>
              <TouchableOpacity
                style={styles.circleButton}
                onPress={() => navigate('Downloads')}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel="Downloads"
              >
                <Feather name="download" size={23} color="#FFFFFF" />
              </TouchableOpacity>
            </Animated.View>
          );
        }}
        tabBar={renderTabBar}
      >
        <CurvedBottomBarExpo.Screen
          name="Dashboard"
          position="LEFT"
          component={DashboardScreen}
          options={{ headerShown: false, title: 'Ship Inspection Platform' }}
        />
        <CurvedBottomBarExpo.Screen
          name="Categories"
          position="LEFT"
          component={CategoriesScreen}
          options={{ headerShown: false, title: 'My Inspections' }}
        />
        <CurvedBottomBarExpo.Screen
          name="Downloads"
          position="CIRCLE"
          component={DownloadsScreen}
          options={{ headerShown: false, title: 'Downloads' }}
        />
        <CurvedBottomBarExpo.Screen
          name="Status"
          position="RIGHT"
          component={StatusScreen}
          options={{ headerShown: false, title: 'Reports' }}
        />
        <CurvedBottomBarExpo.Screen
          name="Profile"
          position="RIGHT"
          component={ProfileScreen}
          options={{ headerShown: false, title: 'My Profile' }}
        />
      </CurvedBottomBarExpo.Navigator>
    </View>
  );
}

export default function AppNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="Splash"
        screenOptions={{
          // Every screen renders the shared <AppBar /> component directly,
          // ensuring identical header height, padding, back button, and
          // typography across Android and iOS with zero duplicate headers.
          headerShown: false,
          headerStyle: { backgroundColor: '#12233F' },
          headerTintColor: '#fff',
          headerTitleStyle: { fontFamily: FONT_FAMILY.bold, fontSize: 18 },
        }}
      >
        <Stack.Screen name="Splash" component={SplashScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
        <Stack.Screen name="InspectionDetails" component={InspectionDetailsScreen} options={{ title: 'Inspection Details' }} />
        <Stack.Screen name="ProjectVessels" component={ProjectVesselsScreen} options={{ title: 'Project Vessels' }} />
        <Stack.Screen name="DocumentVerification" component={DocumentVerificationScreen} options={{ title: 'Document Verification' }} />
        <Stack.Screen name="DocumentReview" component={DocumentReviewScreen} options={{ title: 'Verify Document' }} />
        <Stack.Screen name="EditProfile" component={EditProfileScreen} options={{ title: 'Edit Profile' }} />
        <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: 'Change Password' }} />
        <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications' }} />
        <Stack.Screen name="HelpSupport" component={HelpSupportScreen} options={{ title: 'Help & Support' }} />
        <Stack.Screen name="SectionChecklist" component={SectionChecklistScreen} options={{ title: 'Checklist' }} />
        <Stack.Screen name="Remarks" component={RemarksScreen} options={{ title: 'Remarks' }} />
        <Stack.Screen name="PhotoEvidence" component={PhotoEvidenceScreen} options={{ title: 'Photo Evidence' }} />
        <Stack.Screen name="ReviewSubmit" component={ReviewSubmitScreen} options={{ title: 'Inspection Preview' }} />
        <Stack.Screen name="ReportDetail" component={ReportDetailScreen} options={{ title: 'Report Detail' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  mainTabsContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  bottomBar: {},
  shadow: {
    shadowColor: '#12233F',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
  },
  circleButton: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnCircleUp: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1879D6',
    bottom: 24,
    shadowColor: '#12233F',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 6,
  },
  btnCircleUpActive: {
    backgroundColor: '#12233F',
  },
  tabbarItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
  },
  tabLabel: {
    fontFamily: FONT_FAMILY.semiBold,
    fontSize: 11,
    marginTop: 3,
  },
});
