# Подключение Supabase

Локальный запуск работает без облака. Supabase используется для явной публикации
схем и чтения их версий по учётной записи пользователя. Редактор автоматически
сохраняет рабочие версии схем и записывает статусы запусков в локальный PostgreSQL.

## 1. Проект и авторизация

1. Создайте проект Supabase и скопируйте его Project URL вида
   `https://<project-ref>.supabase.co`. Сохраните URL как `NEF_SUPABASE_URL`.
2. В **Authentication** включите вход по email и создайте отдельного тестового
   пользователя с подтверждённым email. Для проверки через JWKS используйте
   асимметричный ключ подписи **ES256** или **RS256**.
3. Скопируйте **publishable key** для обращения к Supabase Auth. Он разрешает
   приложению обратиться к Auth API. Пользователя удостоверяет отдельный
   access token. Бэкенд проверяет подпись токена по JWKS, срок действия,
   issuer, audience и роль `authenticated`, затем берёт UUID владельца из `sub`.
   [Токены и JWKS](https://supabase.com/docs/guides/auth/jwts#verifying-a-jwt-from-supabase) ·
   [Ключи API](https://supabase.com/docs/guides/getting-started/api-keys)

Ключи `sb_secret_…` и `service_role` этому приложению не нужны.
Они дают расширенный доступ. Пароль PostgreSQL, access token и административный
DSN храните вне Git и переменных `VITE_*`. Редактор получает publishable key
от бэкенда вместе с адресом проекта для входа.

## 2. Приватная схема PostgreSQL

1. В **Connect** возьмите строку подключения PostgreSQL и скачайте сертификат CA
   из настроек SSL. Для подключения по IPv4 используйте **Session pooler**, если
   прямой адрес проекта недоступен. Сохраните исходные имя хоста и формат имени
   пользователя из строки подключения. [Подключение к PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Создайте отдельную роль `nef_app` с правом входа и собственным случайным
   паролем. Роль должна быть без административных прав и `BYPASSRLS`.
   Например, из SQL Editor под администратором выполните
   `CREATE ROLE nef_app LOGIN PASSWORD '<отдельный случайный пароль>'`.
3. Скопируйте нужные поля из `.env.example` в корневой `.env`. Заполните
   `NEF_CLOUD_HOST`, `NEF_CLOUD_PORT`, `NEF_CLOUD_DB`, `NEF_CLOUD_ADMIN_USER`,
   `NEF_CLOUD_ADMIN_PASSWORD` и `NEF_SUPABASE_CA_FILE`. Для Session pooler
   административный логин обычно имеет вид `postgres.<project-ref>`.
   Пароль вводится в исходном виде, без URL-кодирования. Из корня репозитория запустите:

   ```powershell
   backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
   backend/.venv/Scripts/python.exe -m backend.app.db.cloud_setup
   ```

   Скрипт создаёт приватную схему `nef_cloud`, таблицы профилей, графов и снимков,
   минимальные права для `nef_app` и политики доступа по владельцу. Если роль
   называется иначе, задайте `NEF_CLOUD_RUNTIME_ROLE` перед запуском. Оставьте
   `nef_cloud` вне списка схем, опубликованных в Supabase Data API.
   Административный пароль нужен только для настройки. После установки очистите
   `NEF_CLOUD_ADMIN_PASSWORD` в `.env`.
   [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)

## 3. Включение в Docker

В корневом `.env` заполните `NEF_SUPABASE_URL`, `NEF_CLOUD_HOST`,
`NEF_CLOUD_USER` и `NEF_CLOUD_PASSWORD`. Для входа из редактора добавьте `NEF_SUPABASE_PUBLISHABLE_KEY`
со значением `sb_publishable_…`. Для Session pooler логин роли обычно имеет форму
`nef_app.<project-ref>`. Docker передаёт бэкенду пароль роли приложения и
монтирует CA-сертификат из `NEF_SUPABASE_CA_FILE`. По умолчанию используется
`prod-ca-2021.crt` из корня проекта. Административный пароль в контейнер не
передаётся.
Держите `.env` вне Git. У пользователя с правом администрировать Docker есть
доступ к окружению контейнеров, поэтому не публикуйте вывод `docker inspect`
или `docker compose config` для облачного стека.

```powershell
docker compose up --build --wait
```

Для локального запуска оставьте `NEF_SUPABASE_URL` пустым.

## 4. Облачные схемы в редакторе

В редакторе нажмите название схемы и выберите **Облачные схемы**. Создайте
учётную запись или войдите под существующей. Если в Supabase включено
подтверждение почты, сначала откройте ссылку из письма. Кнопка **Опубликовать
текущую схему** сохраняет граф в облаке. В списке можно открыть последнюю версию
или выбрать сохранённую версию через **Версии**. На другом устройстве откройте
приложение с тем же облачным проектом и войдите под тем же аккаунтом.

Для удаления схемы на уже настроенном проекте откройте Supabase SQL Editor
и выдайте роль приложения право на удаление. Если при настройке указали
другую роль в `NEF_CLOUD_RUNTIME_ROLE`, подставьте её имя.

```sql
GRANT DELETE ON TABLE nef_cloud.workflows TO nef_app;
```

Политика доступа по владельцу действует и при удалении. Вместе со схемой
удаляются её облачные версии.

## 5. Проверка через API

Получите access token подтверждённого тестового пользователя через Supabase Auth
и передайте его бэкенду. Пример PowerShell использует переменные `$project` и
`$publishableKey` из вашего проекта. Приложение доступно через прокси фронтенда.

```powershell
$credential = Get-Credential -Message "Email и пароль тестового пользователя Supabase"
$session = Invoke-RestMethod -Method Post `
  -Uri "$project/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = $publishableKey } -ContentType application/json `
  -Body (@{ email = $credential.UserName; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($session.access_token)" }
Invoke-RestMethod http://127.0.0.1:5173/api/cloud/workflows -Headers $headers
```

Пустой список при первом запуске ожидаем. Для явной публикации отправьте
`PUT /api/cloud/workflows/{id}` с телом `{ "expectedRevision": 0, "workflow": {...} }`.
Для следующей версии передайте текущую облачную ревизию. При несовпадении сервер
вернёт HTTP 409, а существующие версии сохранятся. Конкретный снимок читается
через `GET /api/cloud/workflows/{id}/versions/{revision}`. Идентификатор владельца
сервер берёт из проверенного пользовательского токена.
