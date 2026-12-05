# StrictAI — $0 Production Deployment Guide

Покрокова інструкція для розгортання повного стеку StrictAI з нульовим бюджетом ($0/міс):
- **Рекомендований єдиний хостинг (Landing `/` + PWA `/app/` + AI Gateway `/api/tutor`)**: Render.com (`server.mjs` + Blueprint `render.yaml`)
- **Альтернативний фронтенд і шлюз**: Cloudflare Pages + Cloudflare Workers Free (100k запитів/день) + Gemini API Free Tier
- **Auth & Database**: Firebase Spark Free (Auth + Firestore)
- **Android APK**: GitHub Actions + GitHub Releases

---

## 1. Render.com (Єдиний хостинг `/` + `/app/` + `/api/tutor`)

Сервер [`server.mjs`](../server.mjs) (Node 20+ ESM без сторонніх залежностей) обслуговує лендінг `/`, мобільну PWA `/app/` (з редіректом `301` із `/app` на `/app/`), health-check `/health` і 3-ешелонний AI-шлюз `POST /api/tutor` на одному домені без накладних витрат CORS.

### Крок 1.1. Деплой через Blueprint (`render.yaml`) в один клік

1. Відкрийте [Render Dashboard](https://dashboard.render.com/) -> **New +** -> **Blueprint**.
2. Підключіть GitHub-репозиторій `Devguy-incell/StrictAI` та оберіть гілку `main`.
3. Render автоматично прочитає [`render.yaml`](../render.yaml):
   - **Runtime**: `node` (Node 20)
   - **Build command**: `npm ci --omit=dev`
   - **Start command**: `npm start` (`node server.mjs`)
   - **Health check**: `/health`
4. Натисніть **Apply** для запуску першого деплою.

### Крок 1.2. Налаштування `GEMINI_API_KEYS` у Render Dashboard

1. Отримайте один або кілька безкоштовних ключів у [Google AI Studio](https://aistudio.google.com/apikey).
2. У Render Dashboard відкрийте сервіс `strictai` -> **Environment** -> **Environment Variables**.
3. Знайдіть змінну `GEMINI_API_KEYS` (`sync: false` у `render.yaml`) та вставте ключі через кому без пробілів і лапок:
   ```text
   AIzaSyKey1...,AIzaSyKey2...,AIzaSyKey3...
   ```
4. *(Опційно)* Якщо використовуєте власну назву сервісу або кастомний домен, оновіть `ALLOWED_ORIGINS` (за замовчуванням `server.mjs` автоматично додає `process.env.RENDER_EXTERNAL_URL` та `https://strictai.onrender.com`).
5. Збережіть зміни — Render автоматично перезапустить сервіс.

### Крок 1.3. Перевірка після деплою та Firebase Authorized Domains

1. Перевірте `https://<your-app>.onrender.com/health` — очікується відповідь `200 OK` із `{"ok":true,"service":"strictai","version":"3.4.0","gateway":"3-echelon","render":true,"storage":{"persistent":true,"backend":"upstash-redis"}}` (або `"backend":"memory"`, якщо Upstash ще не підключено).
2. Відкрийте [Firebase Console](https://console.firebase.google.com/) -> **Authentication** -> **Settings** -> **Authorized domains** -> **Add domain** та обов'язково додайте `<your-app>.onrender.com` (наприклад, `strictai.onrender.com`), щоб працював вхід через Google / Email.

### Крок 1.4. Налаштування `ADMIN_TELEMETRY_KEY` та перевірка приватної телеметрії

1. Згенеруйте криптографічно стійкий ключ адмін-доступу (наприклад, `openssl rand -hex 32`).
2. У Render Dashboard відкрийте сервіс `strictai` -> **Environment** -> **Environment Variables** -> задайте `ADMIN_TELEMETRY_KEY` (`sync: false` у `render.yaml`) і збережіть зміни.
3. Запитуйте агреговану воронку та метрики AI-шлюзу через захищений endpoint `GET /api/telemetry/summary` із заголовком `X-Admin-Key`:
   ```bash
   curl -sS -H "X-Admin-Key: <ВАШ_ADMIN_TELEMETRY_KEY>" \
     "https://<your-app>.onrender.com/api/telemetry/summary" | jq .
   ```
   *(Якщо `ADMIN_TELEMETRY_KEY` не задано або ключ невірний/відсутній, endpoint повертає `401`/`403` fail-closed).*

### Крок 1.5. Підключення Upstash Redis Free (персистентна телеметрія, rate-limit та ідемпотентність оплат)

Без Upstash сервер працює у режимі `memory` (лічильники скидаються при рестарті). Щоб увімкнути персистентність безкоштовно ($0/міс):

1. Зареєструйтеся на [Upstash Console](https://console.upstash.com/) -> **Redis** -> **Create Database** (оберіть безкоштовний тариф Free та регіон поблизу `frankfurt`).
2. На сторінці бази перейдіть у блок **REST API** та скопіюйте `UPSTASH_REDIS_REST_URL` і `UPSTASH_REDIS_REST_TOKEN`.
3. У Render Dashboard (`strictai` -> **Environment**) додайте обидві змінні (`sync: false` у `render.yaml`). Після перезапуску `/health` покаже `"storage":{"persistent":true,"backend":"upstash-redis"}`.

### Крок 1.6. Підключення Monobank Acquiring та автоактивації StrictPass у Firestore

Без `MONOBANK_TOKEN` endpoint `POST /api/payments/create-invoice` працює у безпечному `sandbox`-режимі. Для реальних платежів:

1. У кабінеті [Monobank Acquiring](https://web.monobank.ua/) випустіть API-токен (`X-Token`) та додайте його в Render як `MONOBANK_TOKEN`.
2. Переконайтеся, що публічний URL сервісу доступний для webhook-запитів `POST /api/payments/monobank/webhook` (або `/api/payments/webhook`). Сервер автоматично формує `webHookUrl` із `RENDER_EXTERNAL_URL` або `MONOBANK_WEBHOOK_URL` та перевіряє підпис `X-Sign` (ECDSA P-256 SHA-256).
3. Для автоматичної активації `entitlementTier` та `strictPassVerified: true` у `users/{uid}` Firestore після успішного платежу згенеруйте ключ сервіс-акаунта у **Firebase Console** -> **Project settings** -> **Service accounts** -> **Generate new private key**, та вставте JSON одним рядком у змінну `FIREBASE_SERVICE_ACCOUNT_JSON` на Render.
4. Адмін-панель телеметрії та останніх замовлень доступна на `/admin` (захищено `ADMIN_TELEMETRY_KEY`).

### Крок 1.7. Заповнення юридичних реквізитів (`offer.html` та `privacy.html`)

Перед публічним комерційним запуском обов'язково замініть плейсхолдери `[НАЗВА ФОП / ЄДРПОУ / EMAIL]` у файлах [`offer.html`](../offer.html) та [`privacy.html`](../privacy.html) на актуальні реквізити суб'єкта господарювання та контактну адресу електронної пошти. Роути `/offer` (`/offer.html`) та `/privacy` (`/privacy.html`) автоматично обслуговуються сервером `server.mjs`.

---

## 2. Cloudflare Pages (Альтернатива: Лендінг `/` + Мобільна PWA `/app/`)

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

## 3. Cloudflare Workers (`worker/` — Альтернативний AI Шлюз)

Шлюз [`worker/llm-proxy.js`](../worker/llm-proxy.js) реалізує 3-ешелонний захист від jailbreak і ротацію безкоштовних ключів Gemini API.

### Крок 3.1. Авторизація та створення KV для rate-limit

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

### Крок 3.2. Додавання пулу безкоштовних ключів Gemini API

Отримайте 1 або кілька ключів у [Google AI Studio](https://aistudio.google.com/apikey) та збережіть через секрет Wrangler (через кому, без пробілів і лапок):

```bash
npx wrangler secret put GEMINI_API_KEYS
# Введіть: AIzaSyKey1...,AIzaSyKey2...,AIzaSyKey3...
```

### Крок 3.3. Перевірка `ALLOWED_ORIGINS` та деплой

Переконайтеся, що у [`worker/wrangler.toml`](../worker/wrangler.toml) вказано ваш реальний домен Pages (та Capacitor-схеми):

```toml
[vars]
ALLOWED_ORIGINS = "https://strictai.pages.dev,capacitor://localhost,https://localhost,http://localhost:8080,http://127.0.0.1:8080"
```

Задеплойте Worker:

```bash
npx wrangler deploy
```

### Крок 3.4. Прив'язка маршруту `/api/tutor`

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

## 4. Firebase Spark Free (Auth + Firestore)

### Крок 4.1. Створення проєкту та Auth

1. Відкрийте [Firebase Console](https://console.firebase.google.com/) -> **Add project** (тариф **Spark — Free $0/month**).
2. Перейдіть у **Authentication** -> **Sign-in method** та увімкніть:
   - **Email/Password**
   - **Google**
3. Перейдіть у **Authentication** -> **Settings** -> **Authorized domains** -> **Add domain** та додайте:
   - `<your-app>.onrender.com` *(наприклад, `strictai.onrender.com`)*
   - `strictai.pages.dev` *(якщо використовуєте Cloudflare Pages, та ваш власний домен)*
   - `localhost` *(для локальної розробки та Capacitor WebView)*

### Крок 4.2. Деплой Firestore Security Rules

1. Створіть базу у **Firestore Database** -> **Create database** -> **Start in production mode**.
2. Встановіть/авторизуйтеся у Firebase CLI та задеплойте правила з кореня репозиторію:

```bash
cd /home/desty/StrictAI
npx -y firebase-tools@latest login
npx -y firebase-tools@latest use --add   # оберіть створений проєкт
npx -y firebase-tools@latest deploy --only firestore:rules
```

*(У headless/CI середовищі використовуйте `FIREBASE_TOKEN` або `GOOGLE_APPLICATION_CREDENTIALS` разом із `--non-interactive --project <PROJECT_ID>`).*

### Крок 4.3. Підключення `window.STRICT_FIREBASE_CONFIG`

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

## 5. GitHub Releases Android APK (Capacitor + CI/CD)

Workflow [`.github/workflows/build-apk.yml`](../.github/workflows/build-apk.yml) автоматично збирає APK виключно з папки `app/` (`webDir: "app"`).

### Крок 5.1. Реліз у один крок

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

### Крок 5.2. (Опційно) Підписання Release APK для Google Play / продакшену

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
