/* Синхронізація через Firebase: вхід Google (компʼютер) або email+пароль
   (надійно працює і в PWA на iPhone, де Google-вхід часто блокується).
   Дані користувача — один документ users/{uid} у Firestore:
   { transactions, settings, updatedAtMs, deviceId }.
   Локальна копія в localStorage лишається: апка працює офлайн і без акаунта. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  signInWithEmailAndPassword, createUserWithEmailAndPassword,
  EmailAuthProvider, linkWithCredential, onAuthStateChanged, signOut,
  updatePassword, reauthenticateWithCredential, reauthenticateWithPopup,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, getDoc, setDoc, onSnapshot,
} from 'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js';
import { firebaseConfig, FIREBASE_CONFIGURED } from './firebase-config.js';

const $ = (id) => document.getElementById(id);
const app = window.BudgetApp;

const deviceId = (() => {
  let id = localStorage.getItem('budgetPwa.v1.deviceId');
  if (!id) {
    id = 'dev-' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem('budgetPwa.v1.deviceId', id);
  }
  return id;
})();

let auth = null;
let db = null;
let user = null;
let unsubscribe = null;
let pushTimer = null;
let lastAppliedMs = 0;
let firstSyncDone = false;

function setStatus(text, isError) {
  const el = $('sync-status');
  if (!el) return;
  el.textContent = text;
  el.className = 'preview' + (isError ? ' sync-error' : '');
}

function renderAuthUi() {
  const signedIn = !!user;
  $('sync-signed-out').hidden = signedIn;
  $('sync-signed-in').hidden = !signedIn;
  if (signedIn) {
    $('sync-user-email').textContent = user.email || 'Акаунт Google';
  }
}

function mergeData(local, cloud) {
  // Обʼєднання: записи з обох пристроїв, за id; при однаковому id
  // перемагає новіший updatedAt. Видалення теж синхронізується через
  // «надгробки» deleted, інакше стара копія на іншому пристрої
  // воскрешала б видалений запис при кожному вході.
  const byId = new Map();
  for (const t of (cloud.transactions || [])) byId.set(t.id, t);
  for (const t of (local.transactions || [])) {
    const existing = byId.get(t.id);
    if (!existing || (t.updatedAt || t.createdAt || 0) > (existing.updatedAt || existing.createdAt || 0)) {
      byId.set(t.id, t);
    }
  }
  const tombstones = new Map();
  const cutoff = Date.now() - 365 * 24 * 60 * 60 * 1000;
  for (const d of [...(cloud.deleted || []), ...(local.deleted || [])]) {
    if (!d || !d.id || (d.deletedAt || 0) < cutoff) continue;
    const existing = tombstones.get(d.id);
    if (!existing || d.deletedAt > existing.deletedAt) tombstones.set(d.id, d);
  }
  const transactions = [...byId.values()].filter((t) => {
    const tomb = tombstones.get(t.id);
    return !tomb || (t.updatedAt || t.createdAt || 0) > tomb.deletedAt;
  });
  const cloudLimit = cloud.settings && cloud.settings.limit;
  const localLimit = local.settings && local.settings.limit;
  return {
    transactions,
    settings: { limit: cloudLimit != null ? cloudLimit : (localLimit != null ? localLimit : null) },
    deleted: [...tombstones.values()],
  };
}

function sameData(a, b) {
  const norm = (d) => JSON.stringify({
    transactions: [...(d.transactions || [])].sort((x, y) => String(x.id).localeCompare(String(y.id))),
    settings: d.settings || { limit: null },
    deleted: [...(d.deleted || [])].sort((x, y) => String(x.id).localeCompare(String(y.id))),
  });
  return norm(a) === norm(b);
}

async function pushNow() {
  if (!user || !db) return;
  const payload = {
    transactions: app.getData().transactions,
    settings: app.getData().settings,
    deleted: app.getData().deleted || [],
    updatedAtMs: Date.now(),
    deviceId,
  };
  lastAppliedMs = payload.updatedAtMs;
  try {
    await setDoc(doc(db, 'users', user.uid), payload);
    const time = new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    setStatus('Синхронізовано о ' + time + '.');
  } catch (e) {
    setStatus('Не вдалося синхронізувати. Дані збережено на пристрої, спробую ще раз при наступній зміні.', true);
  }
}

function schedulePush() {
  if (!user) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushNow, 700);
}

async function startSync(currentUser) {
  user = currentUser;
  renderAuthUi();
  if (!user) {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    firstSyncDone = false;
    setStatus('Не ввійшов. Дані зберігаються тільки на цьому пристрої.');
    return;
  }
  setStatus('Підключаю синхронізацію…');
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const cloud = snap.data();
      const merged = mergeData(app.getData(), cloud);
      lastAppliedMs = cloud.updatedAtMs || 0;
      app.replaceData(merged);
      // Якщо обʼєднане відрізняється від хмарного (нові, змінені
      // або видалені записи з цього пристрою) — одразу відправити.
      if (!sameData(merged, cloud)) {
        await pushNow();
      }
    } else {
      await pushNow(); // перший вхід: локальні дані стають хмарними
    }
  } catch (e) {
    setStatus('Не вдалося прочитати хмарні дані. Перевір зʼєднання.', true);
  }
  firstSyncDone = true;
  if (unsubscribe) unsubscribe();
  unsubscribe = onSnapshot(ref, (snap) => {
    if (!snap.exists()) return;
    const cloud = snap.data();
    if (cloud.deviceId === deviceId) return; // власний запис
    if ((cloud.updatedAtMs || 0) <= lastAppliedMs) return;
    lastAppliedMs = cloud.updatedAtMs || 0;
    // Обʼєднуємо, а не перезаписуємо: локальні зміни, які ще не
    // встигли піти в хмару (наприклад, офлайн), не мають губитися.
    const merged = mergeData(app.getData(), cloud);
    app.replaceData(merged);
    if (!sameData(merged, cloud)) schedulePush();
    const time = new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    setStatus('Оновлено з іншого пристрою о ' + time + '.');
  }, () => {
    setStatus('Синхронізація тимчасово недоступна. Дані на пристрої в безпеці.', true);
  });
  if (firstSyncDone) {
    const time = new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
    setStatus('Синхронізовано о ' + time + '.');
  }
}

function authErrorText(e) {
  const code = (e && e.code) || '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) {
    return 'Неправильний email або пароль.';
  }
  if (code.includes('email-already-in-use')) return 'Цей email уже зареєстровано — натисни «Увійти».';
  if (code.includes('weak-password')) return 'Пароль закороткий, треба щонайменше 8 символів.';
  if (code.includes('invalid-email')) return 'Email виглядає неправильно.';
  if (code.includes('popup-closed') || code.includes('cancelled')) return 'Вхід скасовано.';
  if (code.includes('network')) return 'Немає зʼєднання з інтернетом.';
  if (code.includes('provider-already-linked')) return 'Пароль для цього акаунта вже встановлено.';
  if (code.includes('requires-recent-login')) return 'Для зміни пароля треба підтвердити вхід: введи поточний пароль або вийди й увійди знову.';
  if (code.includes('credential-already-in-use')) return 'Цей email уже привʼязано до іншого акаунта.';
  return 'Не вдалося ввійти. Спробуй ще раз або увійди за email і паролем.';
}

function isStandalone() {
  return window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;
}

/** Валідація нового пароля. Повертає текст помилки або null, якщо все добре. */
function validateNewPassword(password, repeat) {
  if (!password) return 'Введи новий пароль.';
  if (/[\u0400-\u04FF]/.test(password)) {
    return 'Пароль містить кирилицю — схоже, не перемкнув розкладку клавіатури. Використовуй латинські літери.';
  }
  if (/\s/.test(password)) return 'Пароль не має містити пробілів.';
  if (!/^[\x21-\x7E]+$/.test(password)) {
    return 'Пароль може містити тільки латинські літери, цифри та символи на кшталт ! ? . _ -';
  }
  if (password.length < 8) return 'Пароль закороткий, треба щонайменше 8 символів.';
  if (password.length > 64) return 'Пароль задовгий, максимум 64 символи.';
  if (!/[A-Za-z]/.test(password)) return 'Додай у пароль хоча б одну латинську літеру.';
  if (!/[0-9]/.test(password)) return 'Додай у пароль хоча б одну цифру.';
  if (repeat !== undefined && password !== repeat) return 'Паролі не збігаються. Перевір обидва поля.';
  return null;
}

function initSync() {
  if (!FIREBASE_CONFIGURED) {
    setStatus('Синхронізацію ще не підключено (немає конфіга Firebase). Дані на цьому пристрої.');
    $('sync-google').disabled = true;
    $('sync-email-login').disabled = true;
    $('sync-email-register').disabled = true;
    return;
  }
  const firebaseApp = initializeApp(firebaseConfig);
  auth = getAuth(firebaseApp);
  db = initializeFirestore(firebaseApp, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });

  app.onLocalSave(schedulePush);

  getRedirectResult(auth).catch((e) => setStatus(authErrorText(e), true));
  onAuthStateChanged(auth, (u) => { startSync(u); });

  $('sync-google').addEventListener('click', async () => {
    const provider = new GoogleAuthProvider();
    try {
      if (isStandalone()) {
        // У PWA на iPhone popup не повертає результат; redirect — єдиний шанс,
        // але Google може його заблокувати, тоді допоможе email+пароль.
        setStatus('Перенаправляю на вхід Google…');
        await signInWithRedirect(auth, provider);
      } else {
        await signInWithPopup(auth, provider);
      }
    } catch (e) {
      setStatus(authErrorText(e), true);
    }
  });

  const emailPassword = () => ({
    email: $('sync-email').value.trim(),
    password: $('sync-password').value,
  });

  $('sync-password').addEventListener('input', (e) => {
    if (/[\u0400-\u04FF]/.test(e.target.value)) {
      setStatus('Увага: у паролі кирилиця — перевір розкладку клавіатури.', true);
    }
  });

  $('sync-email-login').addEventListener('click', async () => {
    const { email, password } = emailPassword();
    if (!email || !password) return setStatus('Введи email і пароль.', true);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (e) { setStatus(authErrorText(e), true); }
  });

  $('sync-email-register').addEventListener('click', async () => {
    const { email, password } = emailPassword();
    if (!email || !password) return setStatus('Введи email і пароль.', true);
    const problem = validateNewPassword(password);
    if (problem) return setStatus(problem, true);
    if (!window.confirm('Створити новий акаунт? Якщо ти вже входив через Google на компʼютері, не створюй окремий акаунт тут — дані розійдуться. Натомість встанови пароль у налаштуваннях на компʼютері й увійди тут кнопкою «Увійти».')) return;
    try {
      await createUserWithEmailAndPassword(auth, email, password);
    } catch (e) { setStatus(authErrorText(e), true); }
  });

  $('sync-set-password').addEventListener('click', async () => {
    if (!user || !user.email) return;
    const current = $('sync-current-password').value;
    const password = $('sync-new-password').value;
    const repeat = $('sync-repeat-password').value;
    const problem = validateNewPassword(password, repeat);
    if (problem) return setStatus(problem, true);
    if (current && current === password) return setStatus('Новий пароль збігається з поточним.', true);

    const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
    const hasGoogleProvider = user.providerData.some((p) => p.providerId === 'google.com');
    try {
      if (!hasPasswordProvider) {
        await linkWithCredential(user, EmailAuthProvider.credential(user.email, password));
      } else {
        if (current) {
          await reauthenticateWithCredential(
            user, EmailAuthProvider.credential(user.email, current));
        }
        try {
          await updatePassword(user, password);
        } catch (e) {
          if (e && e.code && e.code.includes('requires-recent-login') && hasGoogleProvider && !current) {
            await reauthenticateWithPopup(user, new GoogleAuthProvider());
            await updatePassword(user, password);
          } else {
            throw e;
          }
        }
      }
      $('sync-current-password').value = '';
      $('sync-new-password').value = '';
      $('sync-repeat-password').value = '';
      setStatus('Пароль змінено. На інших пристроях наступного разу входь уже з новим паролем; там, де ти вже ввійшов, вхід збережеться.');
    } catch (e) { setStatus(authErrorText(e), true); }
  });

  $('sync-sign-out').addEventListener('click', async () => {
    try { await signOut(auth); } catch (e) { setStatus(authErrorText(e), true); }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSync);
} else {
  initSync();
}
