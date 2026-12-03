import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import { Asset } from 'expo-asset';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as ExpoSplashScreen from 'expo-splash-screen';
import AppStatusBar from '../components/AppStatusBar';
import { useInspection } from '../services/InspectionContext';

const SPLASH_VIDEO_MODULE = require('../assets/videos/ship_splash.mp4');

export default function SplashScreen({ navigation }) {
  // authReady becomes true once the stored token has been read and published, so
  // a signed-in cold start lands on the dashboard and a signed-out one on login.
  const { token, authReady } = useInspection();
  const { width, height } = useWindowDimensions();
  const [videoFinished, setVideoFinished] = useState(false);
  const navigatedRef = useRef(false);

  // Prefer the local file:// URI preloaded by Asset.loadAsync in App.js so
  // Android ExoPlayer never fails on Metro HTTP streaming / missing range headers.
  const videoSource = useMemo(() => {
    try {
      const asset = Asset.fromModule(SPLASH_VIDEO_MODULE);
      if (asset && asset.localUri) {
        return { uri: asset.localUri };
      }
    } catch {
      // Fallback to bundled module id below.
    }
    return SPLASH_VIDEO_MODULE;
  }, []);

  const player = useVideoPlayer(videoSource, (p) => {
    p.loop = false;
    p.muted = true;
    p.playbackRate = 1.4;
    p.play();
  });

  // Compact centered dimensions preserving the video's 9:16 (720x1280) aspect ratio
  // so the splash animation looks crisp and balanced instead of oversized.
  const maxVideoW = Math.min(width * 0.72, 270);
  const maxVideoH = Math.min(height * 0.58, Math.round(maxVideoW * (1280 / 720)));
  const videoWidth = Math.round(maxVideoH * (720 / 1280));
  const videoHeight = maxVideoH;

  useEffect(() => {
    // Ensure native splash hides even if onFirstFrameRender is delayed.
    const hideFallback = setTimeout(() => {
      ExpoSplashScreen.hideAsync().catch(() => {});
    }, 500);

    // Safety fallback (3.6s video at 1.4x finishes in ~2.5s) so navigation never stalls.
    const finishFallback = setTimeout(() => {
      setVideoFinished(true);
    }, 3200);

    const endSub = player.addListener('playToEnd', () => {
      setVideoFinished(true);
    });

    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') {
        try {
          player.play();
        } catch {
          // Ignore if already playing.
        }
      } else if (status === 'error') {
        setVideoFinished(true);
      }
    });

    return () => {
      clearTimeout(hideFallback);
      clearTimeout(finishFallback);
      endSub.remove();
      statusSub.remove();
    };
  }, [player]);

  useEffect(() => {
    if (!authReady || !videoFinished || navigatedRef.current) return;
    navigatedRef.current = true;
    navigation.replace(token ? 'Main' : 'Login');
  }, [authReady, videoFinished, token, navigation]);

  return (
    <View style={styles.container}>
      <AppStatusBar style="dark" />
      <VideoView
        player={player}
        style={{ width: videoWidth, height: videoHeight }}
        contentFit="contain"
        surfaceType="textureView"
        nativeControls={false}
        allowsPictureInPicture={false}
        useExoShutter={false}
        onFirstFrameRender={() => {
          ExpoSplashScreen.hideAsync().catch(() => {});
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
