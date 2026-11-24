import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {
  getDb,
  getPendingResponses as dbGetPending,
  queuePendingResponse as dbQueue,
  removePendingResponse as dbRemove,
  clearPendingResponses as dbClear,
} from './offlineDb';

const TOKEN_KEY = 'inspector_token';

// Answers that the server has NOT confirmed yet.
//
// The inspection answers themselves live on the backend (the mobile inspector
// API). This queue exists only for the case where the phone captured an answer
// while the server was unreachable: that answer is kept here and pushed to the
// backend as soon as it is reachable again. It is never presented as "saved"
// - the UI shows the queued state until the server confirms it.
const PENDING_KEY = 'inspector_pending_responses';

export async function saveToken(token) {
  if (Platform.OS === 'web') {
    await AsyncStorage.setItem(TOKEN_KEY, token);
    return;
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  await AsyncStorage.removeItem(TOKEN_KEY);
}
export async function getToken() {
  if (Platform.OS === 'web') return AsyncStorage.getItem(TOKEN_KEY);

  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (token) return token;

  // Migrate sessions created before tokens were moved to platform secure storage.
  const legacyToken = await AsyncStorage.getItem(TOKEN_KEY);
  if (!legacyToken) return null;
  await SecureStore.setItemAsync(TOKEN_KEY, legacyToken);
  await AsyncStorage.removeItem(TOKEN_KEY);
  return legacyToken;
}
export async function clearToken() {
  if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(TOKEN_KEY);
  await AsyncStorage.removeItem(TOKEN_KEY);
}

// --- Pending (not yet confirmed) answers -----------------------------------
// Backed by SQLite (services/offlineDb.js) so the queue survives restarts.

export async function getPendingResponses() {
  await getDb();
  return dbGetPending();
}

/** Remember an answer the server did not accept yet. */
export async function queuePendingResponse(response) {
  if (!response) return;
  await getDb();
  await dbQueue(response);
}

/** Drop an answer the server has now confirmed. */
export async function removePendingResponse(response) {
  if (!response) return;
  await getDb();
  await dbRemove(response);
}

/** Forget everything in the queue (used when the inspection is submitted). */
export async function clearPendingResponses() {
  await getDb();
  await dbClear();
}
