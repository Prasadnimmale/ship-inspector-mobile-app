import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useFocusEffect } from '@react-navigation/native';

/**
 * Smart foreground + focus automatic synchronization hook.
 *
 * Behavior:
 *  - Runs `syncFn({ isBackgroundPoll: false })` immediately when the screen gains focus.
 *  - Polls `syncFn({ isBackgroundPoll: true })` every `intervalMs` (default 3000ms)
 *    ONLY while the screen is focused AND the app is in the foreground (`active`)
 *    AND `enabled` is true.
 *  - Pauses polling immediately when the screen loses focus or the app moves to
 *    `background` / `inactive`.
 *  - Resumes and fires an immediate sync when the app returns to `active` or
 *    when network connectivity transitions back to online.
 *  - Never overlaps in-flight requests: the next timer is scheduled after the
 *    current sync promise settles.
 */
export function useAutoSync(syncFn, { intervalMs = 3000, enabled = true, runOnFocus = true } = {}) {
  const syncFnRef = useRef(syncFn);
  syncFnRef.current = syncFn;

  const focusedRef = useRef(false);
  const appStateRef = useRef(AppState.currentState || 'active');
  const onlineRef = useRef(true);
  const inFlightRef = useRef(false);
  const timerRef = useRef(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const canPoll = useCallback(() => {
    return (
      Boolean(enabledRef.current) &&
      focusedRef.current &&
      appStateRef.current === 'active' &&
      onlineRef.current !== false
    );
  }, []);

  const runTick = useCallback(
    async ({ isBackgroundPoll = true } = {}) => {
      clearTimer();
      if (!enabledRef.current || !focusedRef.current) return;
      if (isBackgroundPoll && (appStateRef.current !== 'active' || onlineRef.current === false)) {
        return;
      }
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      try {
        await syncFnRef.current({ isBackgroundPoll });
      } catch {
        // Individual screens handle their own error state; polling stays resilient.
      } finally {
        inFlightRef.current = false;
        if (canPoll() && intervalMs > 0) {
          clearTimer();
          timerRef.current = setTimeout(() => {
            timerRef.current = null;
            runTick({ isBackgroundPoll: true });
          }, intervalMs);
        }
      }
    },
    [clearTimer, canPoll, intervalMs]
  );

  // Start on screen focus, stop on screen blur.
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      if (runOnFocus) {
        runTick({ isBackgroundPoll: false });
      } else if (canPoll() && intervalMs > 0) {
        clearTimer();
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          runTick({ isBackgroundPoll: true });
        }, intervalMs);
      }
      return () => {
        focusedRef.current = false;
        clearTimer();
      };
    }, [runOnFocus, runTick, canPoll, clearTimer, intervalMs])
  );

  // Re-evaluate when `enabled` changes while focused.
  useEffect(() => {
    if (!focusedRef.current) return;
    if (enabled) {
      if (!timerRef.current && !inFlightRef.current && canPoll() && intervalMs > 0) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          runTick({ isBackgroundPoll: true });
        }, intervalMs);
      }
    } else {
      clearTimer();
    }
  }, [enabled, canPoll, clearTimer, intervalMs, runTick]);

  // Pause when app goes to background, immediately sync & resume on foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const prevState = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState !== 'active') {
        clearTimer();
      } else if (prevState !== 'active' && focusedRef.current && enabledRef.current) {
        runTick({ isBackgroundPoll: true });
      }
    });
    return () => {
      if (sub && typeof sub.remove === 'function') sub.remove();
    };
  }, [clearTimer, runTick]);

  // Pause when offline, immediately sync & resume when connectivity returns.
  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      const isOnline = Boolean(state && state.isConnected && state.isInternetReachable !== false);
      const wasOnline = onlineRef.current;
      onlineRef.current = isOnline;
      if (!isOnline) {
        clearTimer();
      } else if (!wasOnline && focusedRef.current && appStateRef.current === 'active' && enabledRef.current) {
        runTick({ isBackgroundPoll: true });
      }
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [clearTimer, runTick]);
}

