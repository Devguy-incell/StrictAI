# StrictAI — $0 Production Deployment Guide

Покрокова інструкція для розгортання повного стеку StrictAI з нульовим бюджетом ($0/міс):
- **Frontend & PWA**: Cloudflare Pages (безлімітний трафік, zero-build)
- **AI Gateway (Socratic Tutor + Anti-Jailbreak)**: Cloudflare Workers Free (100k запитів/день) + Gemini API Free Tier
- **Auth & Database**: Firebase Spark Free (Auth + Firestore)
- **Android APK**: GitHub Actions + GitHub Releases

---

## 1. Cloudflare Pages (Лендінг `/` + Мобільна PWA `/app/`)

1. Відкрийте **Cloudflare Dashboard** -> **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git**.
2. Оберіть репозиторій `Devguy-incell/StrictAI` та гілку `main`.
3. Заповніть налаштування збірки (без build-кроку):
   - **Framework preset**: `None`
   - **Build command**: *(залишити порожнім)*
   - **Build output directory**: `/`
4. Натисніть **Save and Deploy**.
5. Файл `_redirects` (`/app /app/ 301`) автоматично підхопиться Cloudflare Pages і перенаправлятиме `/app` на `/app/`.

> **Результат**: Лендінг доступний на `https://strictai.pages.dev/`, а додаток — на `https://strictai.pages.dev/app/`.

---

## 2. Cloudflare Workers (`worker/` — AI Шлюз)

Шлюз [`worker/llm-proxy.js`](../worker/llm-proxy.js) реалізує 3-ешелонний захист від jailbreak і ротацію безкоштовних ключів Gemini API.

### Крок 2.1. Авторизація та створення KV для rate-limit

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create RATE_LIMIT_KV
```

Скопіюйте отриманий `id` у [`worker/wrangler.toml`](../worker/wrangler.toml) (розкоментуйте секцію `[[kv_namespaces]]`):

```toml
[[kv_namespaces]]
binding = "RATE_LIMIT_KV"
id = "<ВАШ_KV_NAMESPACE_ID>"
```

*(Якщо KV не підключено, `llm-proxy.js` автоматично використовує fallback у пам'яті ізоляту).*

### Крок 2.2. Додавання пулу безкоштовних ключів Gemini API

Отримайте 1 або кілька ключів у [Google AI Studio](https://aistudio.google.com/apikey) та збережіть через секрет Wrangler (через кому, без пробілів і лапок):

```bash
npx wrangler secret put GEMINI_API_KEYS
# Введіть: AIzaSyKey1...,AIzaSyKey2...,AIzaSyKey3...
```

### Крок 2.3. Перевірка `ALLOWED_ORIGINS` та деплой

Переконайтеся, що у [`worker/wrangler.toml`](../worker/wrangler.toml) вказано ваш реальний домен Pages (та Capacitor-схеми):

```toml
[vars]
ALLOWED_ORIGINS = "https://strictai.pages.dev,capacitor://localhost,https://localhost,http://localhost:8080,http://127.0.0.1:8080"
```

Задеплойте Worker:

```bash
npx wrangler deploy
```

### Крок 2.4. Прив'язка маршруту `/api/tutor`

- **Якщо використовуєте власний домен на Cloudflare DNS**:
  1. У Cloudflare Dashboard -> ваш домен -> **Workers Routes** -> **Add route**.
  2. **Route**: `yourdomain.com/api/tutor*`
  3. **Worker**: `strictai-tutor-gateway`
- **Якщо використовуєте стандартний `*.pages.dev` (без кастомного домену)**:
  У [`app/index.html`](../app/index.html) замініть `'/api/tutor'` на ваш `workers.dev` URL (або додайте Cloudflare Pages Function `functions/api/tutor.js`, що проксіює на Worker):
  ```html
  <script>
    window.STRICT_AI_GATEWAY_URL = 'https://strictai-tutor-gateway.<your-subdomain>.workers.dev/api/tutor';
  </script>
  ```

---

## 3. Firebase Spark Free (Auth + Firestore)

### Крок 3.1. Створення проєкту та Auth

1. Відкрийте [Firebase Console](https://console.firebase.google.com/) -> **Add project** (тариф **Spark — Free $0/month**).
2. Перейдіть у **Authentication** -> **Sign-in method** та увімкніть:
   - **Email/Password**
   - **Google**
3. Перейдіть у **Authentication** -> **Settings** -> **Authorized domains** -> **Add domain** та додайте:
   - `strictai.pages.dev` *(та ваш власний домен, якщо є)*
   - `localhost` *(для локальної розробки та Capacitor WebView)*

### Крок 3.2. Деплой Firestore Security Rules

1. Створіть базу у **Firestore Database** -> **Create database** -> **Start in production mode**.
2. Встановіть/авторизуйтеся у Firebase CLI та задеплойте правила з кореня репозиторію:

```bash
cd /home/desty/StrictAI
npx -y firebase-tools@latest login
npx -y firebase-tools@latest use --add   # оберіть створений проєкт
npx -y firebase-tools@latest deploy --only firestore:rules
```

*(У headless/CI середовищі використовуйте `FIREBASE_TOKEN` або `GOOGLE_APPLICATION_CREDENTIALS` разом із `--non-interactive --project <PROJECT_ID>`).*

### Крок 3.3. Підключення `window.STRICT_FIREBASE_CONFIG`

1. У Firebase Console -> **Project settings** -> **Your apps** -> **Add app (`</> Web`)** скопіюйте об'єкт `firebaseConfig`.
2. Додайте його в [`app/index.html`](../app/index.html) перед підключенням `firebase-auth-core.js` (або введіть JSON у налаштуваннях застосунку):

```html
<script>
  window.STRICT_FIREBASE_CONFIG = {
    apiKey: "AIzaSy...",
    authDomain: "<project-id>.firebaseapp.com",
    projectId: "<project-id>",
    storageBucket: "<project-id>.firebasestorage.app",
    messagingSenderId: "...",
    appId: "1:...:web:..."
  };
</script>
```

---

## 4. GitHub Releases Android APK (Capacitor + CI/CD)

Workflow [`.github/workflows/build-apk.yml`](../.github/workflows/build-apk.yml) автоматично збирає APK виключно з папки `app/` (`webDir: "app"`).

### Крок 4.1. Реліз у один крок

Створіть та запуште тег формату `v*`:

```bash
git tag v3.0.0
git push origin v3.0.0
```

GitHub Actions автоматично:
1. Встановить Node 20, Java 21 (Temurin) та Android SDK.
2. Виконає `npm ci`, `npm run check:syntax` та `npx cap sync android`.
3. Збере APK (`StrictAI-v3.0.0-android.apk`) та SHA-256 контрольну суму (`StrictAI-v3.0.0-android.apk.sha256`).
4. Опублікує обидва файли у **GitHub Releases**, завдяки чому кнопка на лендінгу (`https://github.com/Devguy-incell/StrictAI/releases/latest`) одразу віддаватиме актуальний APK.

Також реліз можна запустити вручну з вкладки **Actions** -> **Build & Release Android APK** -> **Run workflow**, вказавши параметр `release_tag` (наприклад, `v3.0.0`).

### Крок 4.2. (Опційно) Підписання Release APK для Google Play / продакшену

Без секретів workflow збирає робочий Debug APK. Для підписаного Release APK:

1. Згенеруйте keystore:
   ```bash
   keytool -genkey -v -keystore strictai-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias strictai
   base64 -w 0 strictai-release.jks
   ```
2. У GitHub репозиторії -> **Settings** -> **Secrets and variables** -> **Actions** додайте 4 секрети:
   - `ANDROID_KEYSTORE_BASE64` — base64 рядок із попереднього кроку
   - `ANDROID_KEYSTORE_PASSWORD` — пароль keystore
   - `ANDROID_KEY_ALIAS` — `strictai`
   - `ANDROID_KEY_PASSWORD` — пароль ключа
