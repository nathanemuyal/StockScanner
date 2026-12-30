import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";

const env = import.meta.env;
export const useEmulator = env.VITE_USE_EMULATOR === "1";

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || "demo-key",
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID || "demo-stockscanner",
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};
const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);

function makeDb() {
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        // the default 40 MB is less than the photos of a busy day: documents pushed out of the cache are read (and billed) again
        cacheSizeBytes: 200 * 1024 * 1024,
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch {
    // persistence unsupported (private mode etc.) -> default memory cache
    return initializeFirestore(app, {});
  }
}
export const db = makeDb();

if (useEmulator) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}
