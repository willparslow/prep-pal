// Paste your Firebase web app config here (see SETUP.md, step 3).
// While this is null, Prep Pal saves on this phone only (no sign-in, no syncing).
//
// It will look like this:
// export const firebaseConfig = {
//   apiKey: "AIza...",
//   authDomain: "prep-pal-12345.firebaseapp.com",
//   projectId: "prep-pal-12345",
//   storageBucket: "prep-pal-12345.firebasestorage.app",
//   messagingSenderId: "1234567890",
//   appId: "1:1234567890:web:abc123"
// };
// Shares the Meal Planner's Firebase project. Prep Pal keeps its data in its own
// collection (prepPal/{uid}), so the two apps never touch each other's data.
export const firebaseConfig = {
  apiKey: "AIzaSyBt3v5ZID9S_FPIQ_wGCu_fY8o696VJg6U",
  authDomain: "meal-planner-b6ad8.firebaseapp.com",
  projectId: "meal-planner-b6ad8",
  storageBucket: "meal-planner-b6ad8.firebasestorage.app",
  messagingSenderId: "521434486255",
  appId: "1:521434486255:web:9f98fc2350f3feb55ad21a"
};

// Firebase library version loaded from Google's CDN (cached for offline use by sw.js)
export const FIREBASE_VERSION = '10.14.1';
