// Конфіг Firebase-проєкту Maksym (budget-pwa-eff66).
// Це публічні ідентифікатори, не пароль: доступ до даних обмежують
// правила Firestore (firestore.rules) — кожен бачить тільки свій документ.
export const firebaseConfig = {
  apiKey: 'AIzaSyD4brXd1u4uS_zKvwxqxSvXFg6MwnxPIto',
  authDomain: 'budget-pwa-eff66.firebaseapp.com',
  projectId: 'budget-pwa-eff66',
  storageBucket: 'budget-pwa-eff66.firebasestorage.app',
  messagingSenderId: '1032764318989',
  appId: '1:1032764318989:web:1f66b03182c0277b16fc44',
};

export const FIREBASE_CONFIGURED = !firebaseConfig.apiKey.startsWith('PASTE_');
