# opencode-go-limits-plugin

Плагин для OpenCode 2, который показывает лимиты подписки **OpenCode Go** в терминальном интерфейсе (TUI) и в **OpenCode Desktop** (GUI).

Один пакет содержит три части:

- **серверную** (`.`) — получает лимиты через OpenCode Go API и отдаёт их по RPC `opencode-go-limits.get`;
- **TUI** (`./tui`) — виджет в сайдбаре, диалог `/go-limits`, строка на главном экране;
- **GUI** (`./gui-experimental`, папка `gui/`) — строка лимитов на вкладке новой сессии, пилюля в заголовке окна, модальный диалог, команда `/go-limits` и метр в шапке выбора модели.

Ключ API всегда резолвится на серверной части OpenCode и в TUI/GUI не передаётся.

## Что показывается

| Окно | Поле API | Смысл |
| --- | --- | --- |
| 5-часовое окно | `rolling` | Скользящий лимит на 5 часов (20% месячного лимита) |
| Недельное окно | `weekly` | Недельный лимит (50% месячного, сброс в понедельник 00:00 UTC) |
| Месячное окно | `monthly` | Месячный лимит (сброс в дату биллингового цикла) |

- Проценты — это доля **использованного** лимита, как её отдаёт API OpenCode Go.
- Цвета: зелёный — обычное состояние, жёлтый — от `warningAt` (по умолчанию 70%), красный — от `dangerAt` (90%) или при статусе `rate-limited`.
- В подробном диалоге показываются использованный и оставшийся процент, локальное время сброса и обратный отсчёт.
- Если обновление не удалось, сохраняются последние успешные данные и показывается предупреждение.
- Если подписка не подключена или ключ отклонён, выводится короткая подсказка (в TUI — в сайдбаре, в GUI — в заголовке) и подробное сообщение в диалоге.

## Требования

- OpenCode `^2.6.0` (проверено на `2.6.7` для CLI/TUI и OpenCode Desktop).
- Активная подписка OpenCode Go, подключённая в OpenCode через `/connect` → **OpenCode Go** (интеграция `opencode-go`), либо переменная окружения `OPENCODE_API_KEY` на сервере OpenCode.
- Для GUI-части OpenCode Desktop должен разрешить плагину возможность `server-rpc` (вызов RPC серверной части; сеть и ключ GUI-части не нужны).

## Установка

Плагин — локальный пакет. Подключите каталог как глобальный локальный плагин:

```bash
# 1. Установить зависимости и локальную self-ссылку (нужна для GUI в OpenCode 2.6.7)
npm install

# 2. Подключить каталог плагина
ln -sfn "$(pwd)" ~/.config/opencode/plugins/opencode-go-limits

# 3. Перезагрузить конфигурацию OpenCode (CLI/TUI)
opencode reload

# 4. Проверить, что плагин загрузился
opencode plugin list
```

В списке должен появиться `opencode-go-limits` с источником `~/.config/opencode/plugins/opencode-go-limits`.

`npm install` через `postinstall` создаёт ссылку `node_modules/opencode-go-limits-plugin -> ..`. Без неё OpenCode 2.6.7 не резолвит экспорт `./gui-experimental` у локального symlink-плагина (в логе сервера появляется `ignoring invalid ./gui-experimental export … Cannot find package 'opencode-go-limits-plugin'`), и GUI-часть не попадает в `/api/plugin`. Если не хотите запускать `npm install`, создайте ссылку вручную:

```bash
mkdir -p node_modules && ln -sfn .. node_modules/opencode-go-limits-plugin
```

Проверить серверную часть без TUI и GUI:

```bash
opencode api post /api/rpc/opencode-go-limits/get --data '{"input":{}}'
```

Ответ содержит `usage.rolling`, `usage.weekly`, `usage.monthly`, `fetchedAt` и источник ключа (`source`).

Проверить, что сервер видит GUI-часть:

```bash
opencode api get /api/plugin
opencode api get '/api/plugin/gui?id=opencode-go-limits'
```

В объекте `opencode-go-limits` в `features` должен быть `"gui": true`, а второй запрос — вернуть `directory` и `manifest` с `gui/plugin.toml`. Если `gui` отсутствует, см. раздел [Если GUI-часть не появляется](#если-gui-часть-не-появляется).

### OpenCode Desktop (GUI)

OpenCode Desktop подхватывает GUI-часть из того же глобального плагина (`~/.config/opencode/plugins/opencode-go-limits`, экспорт `./gui-experimental` → `gui/plugin.toml`).

1. Перезапустите OpenCode Desktop или откройте **Settings → Extensions → Plugins**.
2. Подтвердите включение плагина **OpenCode Go Limits** и выдайте ему возможность `server-rpc`.
3. Если плагин не появился, нажмите **Reload** в списке плагинов или перезапустите приложение.

При изменении файлов GUI-плагина Desktop попросит подтвердить плагин заново (разрешение привязано к SHA-256 файлов).

### Если GUI-часть не появляется

1. Проверьте инвентарь сервера: `opencode api get /api/plugin` — у `opencode-go-limits` должно быть `"gui": true`.
2. Если `gui` нет, проверьте лог `~/.local/share/opencode/log/opencode.log` на `ignoring invalid ./gui-experimental export`. Ошибка `Cannot find package 'opencode-go-limits-plugin'` означает, что не создана self-ссылка: выполните `npm install` (или `mkdir -p node_modules && ln -sfn .. node_modules/opencode-go-limits-plugin`) и затем `opencode reload`.
3. Убедитесь, что `opencode api get '/api/plugin/gui?id=opencode-go-limits'` возвращает `manifest` с `gui/plugin.toml` и не возвращает 404.
4. В Desktop откройте **Settings → Extensions → Plugins**, нажмите **Reload** у **OpenCode Go Limits** (или перезапустите Desktop). Если плагин выключен или ждёт подтверждения — включите его и разрешите `server-rpc`.

Отключить плагин полностью:

```bash
rm ~/.config/opencode/plugins/opencode-go-limits
opencode reload
```

Вместо симлинка можно указать абсолютный путь в `~/.config/opencode/opencode.jsonc` в массиве `plugins` — тогда же можно передать опции (см. ниже).

## Использование в TUI

```text
OpenCode Go                       21%
5ч  █░░░░░░░░░   4% · 2ч 56м
Нед █░░░░░░░░░  19% · 23ч 21м
Мес ██░░░░░░░░  21% · 20д 10ч
```

```text
OpenCode Go — лимиты подписки                          обновлено в 05:37
Ключ: подключение «OpenCode Go»

5-часовое окно                                                        4%
█░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ использовано 4% · осталось 96%
Сброс: 27 дек. 2026 г., 08:36 · через 2 ч 56 мин

Недельное окно                                                       19%
██████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ использовано 19% · осталось 81%
Сброс: 28 дек. 2026 г., 05:00 · через 23 ч 21 мин

Месячное окно                                                        21%
███████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ использовано 21% · осталось 79%
Сброс: 16 янв. 2027 г., 16:21 · через 20 д 10 ч 43 мин

Esc — закрыть · /go-limits — обновить
```

- **В сессии** — блок «OpenCode Go» в боковой панели (`sidebar.content`). Если боковая панель скрыта из-за узкого терминала, используйте команду.
- **`/go-limits`** или **`/go`** — открыть подробный диалог. Каждое открытие запрашивает свежие данные в обход кэша.
- **`Ctrl+P` → «OpenCode Go: лимиты»** — то же самое из палитры команд. ID команды: `opencode-go-limits.show`.
- **`Esc`** — закрыть диалог.
- **Главный экран** — строка `Go 5ч 4% · нед 19% · мес 21%` в футере (`home.footer.status`).

## Использование в OpenCode Desktop (GUI)

GUI-часть повторяет функциональность TUI средствами OpenCode Desktop:

- **Строка лимитов на вкладке новой сессии** (`new-session.composer.after`) — под полем ввода новой сессии, пока диалог ещё не начат, показывается компактная панель «OpenCode Go» с тремя окнами: название, процент, полоса прогресса, остаток и время до сброса. Клик по панели открывает подробный диалог. После отправки первого сообщения строка исчезает вместе с экраном новой сессии; лимиты остаются в пилюле заголовка и по `/go-limits`.
- **Пилюля в заголовке окна** (`titlebar.end`) — значок-спидометр и месячный процент, например `Go 21%`. Видна на главном экране, в сессиях и при боковых вкладках. При исчерпанном лимите или устаревших данных значок меняется на предупреждение. Клик открывает диалог с лимитами; в подсказке — все три окна.
- **Диалог «OpenCode Go — лимиты подписки»** — источник ключа, время последнего обновления, кнопка **Обновить**, баннер о достигнутом лимите, три окна с полосами прогресса, остатком, локальным временем сброса и обратным отсчётом. Показывает загрузку, ошибку подключения и предупреждение об устаревших данных. Закрывается по `Esc`, кнопке закрытия или клику вне диалога.
- **Команда** — в палитре команд `OpenCode Go: лимиты` (ID `opencode-go-limits.show`) и слэш-команда `/go-limits` в композере.
- **Метр в выборе модели (опционально)** — при `showModelPicker: true` данные через `Models.SetGoUsage` передаются в штатный индикатор OpenCode Go в шапке списка моделей. По умолчанию выключено: в OpenCode Desktop 2.6.7 этот индикатор уже заполняет встроенный плагин `usage`, а хост показывает метр только одного плагина, поэтому включайте опцию, только если встроенный индикатор у вас не работает.

### Когда обновляются данные

- При запуске TUI или окна Desktop (с короткими повторами, если сервер ещё не зарегистрировал RPC или не подключился).
- Каждые `refreshIntervalMs` (по умолчанию 60 секунд).
- После завершения, ошибки или прерывания выполнения сессии (`session.execution.*`) — с задержкой 1,5 с, чтобы использование успело учесться.
- При подключении, переключении или смене ключа интеграции `opencode-go`.
- При открытии диалога / нажатии **Обновить** — принудительно, без кэша.

Обратный отсчёт до сброса пересчитывается каждые 30 секунд, даже если новые данные ещё не пришли. Сервер кэширует ответ на `cacheTtlMs` (по умолчанию 10 секунд) и объединяет одновременные запросы в один.

## Опции

Опции передаются через объектную запись плагина в `opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-go-limits",
      "options": {
        "refreshIntervalMs": 60000,
        "showTitlebar": true,
        "showHomeFooter": true,
        "showModelPicker": false,
        "warningAt": 70,
        "dangerAt": 90
      }
    }
  ]
}
```

| Опция | По умолчанию | Где действует | Описание |
| --- | --- | --- | --- |
| `refreshIntervalMs` | `60000` | TUI, GUI | Период фонового обновления, 10 000–600 000 мс |
| `showSidebar` | `true` | TUI | Блок в боковой панели TUI (`sidebar.content`) |
| `showHomeFooter` | `true` | TUI | Компактная строка в футере главного экрана TUI |
| `showTitlebar` | `true` | GUI | Пилюля `Go 21%` в заголовке окна Desktop |
| `showModelPicker` | `false` | GUI | Передавать данные в метр OpenCode Go в шапке выбора модели (`Models.SetGoUsage`); может заменить метр встроенного плагина `usage` |
| `warningAt` | `70` | TUI, GUI | Процент, с которого метр становится жёлтым (0–100) |
| `dangerAt` | `90` | TUI, GUI | Процент, с которого метр становится красным (0–100); если меньше `warningAt`, поднимается до `warningAt` |
| `integrationId` | `"opencode-go"` | сервер, TUI, GUI | ID интеграции OpenCode, из которой берётся ключ и события `credential.*` |
| `apiKeyEnv` | `"OPENCODE_API_KEY"` | сервер | Переменная окружения с ключом, если подключение в OpenCode не найдено |
| `cacheTtlMs` | `10000` | сервер | Время жизни серверного кэша, 0–300 000 мс |
| `timeoutMs` | `15000` | сервер | Таймаут запроса к API, 1 000–60 000 мс |
| `baseUrl` | `"https://opencode.ai/inference/go"` | сервер | Базовый URL API (например, для прокси); запрос идёт на `<baseUrl>/v1/usage` |

## Как это работает и что с безопасностью

1. TUI-часть и GUI-часть вызывают RPC-метод `get` контракта `opencode-go-limits` (`POST /api/rpc/opencode-go-limits/get`).
2. Серверная часть плагина берёт активное подключение интеграции `opencode-go` через `ctx.integration.connection.active/resolve`. Если подключения нет, используется `OPENCODE_API_KEY` из окружения сервера.
3. Сервер делает запрос:

   ```http
   GET https://opencode.ai/inference/go/v1/usage
   Authorization: Bearer <ключ>
   Accept: application/json
   User-Agent: opencode-go-limits-plugin/0.1.0 opencode/<версия OpenCode>
   ```

4. Ответ валидируется и возвращается как `{ usage, fetchedAt, source }`.

Ключ обрабатывается **только на сервере OpenCode**, не передаётся в TUI или GUI, не пишется в логи и не сохраняется плагином. Наружу (на `opencode.ai`) уходят только сам ключ в заголовке `Authorization` и User-Agent. Ключ заново резолвится при каждом реальном запросе, поэтому переподключение или ротация ключа подхватываются без перезапуска. Это же позволяет плагину работать с удалённым сервером OpenCode: TUI и GUI вызывают RPC, а ключ остаётся на сервере.

GUI-часть запрашивает только возможность `server-rpc`; она не использует `network`, `process`, `secrets` или доступ к файлам.

Ожидаемый формат ответа API:

```json
{
  "usage": {
    "rolling": { "status": "ok", "percent": 4, "resetsAt": "2026-12-27T03:36:59.000Z" },
    "weekly": { "status": "ok", "percent": 19, "resetsAt": "2026-12-28T00:00:00.000Z" },
    "monthly": { "status": "ok", "percent": 21, "resetsAt": "2027-01-16T11:21:16.000Z" }
  }
}
```

Документация OpenCode: [Go subscription](https://opencode.ai/docs/console/go/), [Plugins](https://opencode.ai/docs/build/plugins) и [GUI plugins](https://opencode.ai/docs/build/plugins/gui).

## Структура

| Файл | Назначение |
| --- | --- |
| `src/index.ts` | Серверная часть: резолв ключа, RPC-метод `get` |
| `src/rpc.ts` | Контракт RPC и общие типы |
| `src/service.ts` | Запрос к API, валидация ответа, кэш, обработка ошибок |
| `src/format.ts` | Форматирование для TUI |
| `src/tui.tsx` | TUI-часть: слоты, команда `/go-limits`, диалог, автообновление |
| `gui/plugin.toml` | Манифест GUI-плагина (контракт `1.22`, capability `server-rpc`) |
| `gui/init.ts` | GUI-часть: строка на вкладке новой сессии, пилюля в заголовке, диалог, команда, `Models.SetGoUsage` |
| `gui/format.ts` | Форматирование и опции GUI |
| `gui/usage.ts` | Разбор ответа RPC, ошибок и преобразование в `GoUsage` |
| `gui/icons/go.svg` | Иконка-спидометр для заголовка окна |
| `test/` | Юнит-тесты на `bun test` (TUI, GUI, сервер) |

## Разработка

```bash
npm install        # зависимости для типов и тестов
npm run typecheck  # tsc --noEmit + tsc --noEmit -p gui/tsconfig.json
npm test           # bun test
npm run check      # typecheck + тесты
```

### Ручная проверка TUI

```bash
opencode --standalone
```

- На главном экране в футере появится `Go 5ч … · нед … · мес …`.
- В новой сессии (`Ctrl+X`, затем `n`) в боковой панели появится блок «OpenCode Go».
- `/go-limits` откроет диалог; `Esc` закроет его.

### Ручная проверка GUI

Запуск папки `gui/` в OpenCode Desktop на один запуск, без установки и подтверждения:

```bash
opencode-desktop --plugin-dir "$(pwd)/gui" --plugin-hot
```

В macOS бинарник приложения находится в `/Applications/OpenCode.app/Contents/MacOS/OpenCode`.

Быстрый offscreen-снимок без открытия окна (на примере macOS):

```bash
/Applications/OpenCode.app/Contents/MacOS/OpenCode \
  --snap /tmp/go-limits-gui.png --at 2 --size 1400x900 \
  --scene draft --plugin-dir "$(pwd)/gui"
```

В offscreen-снимке без живого сервера плагин покажет состояние загрузки; для проверки состояний с данными, ошибкой и лимитом удобно временно подменить `requestSnapshot` в копии `gui/`.

## Ограничения

- API использования отдаёт только проценты и время сброса; название тарифа (Go / Go Plus / Go Teams) и денежные суммы плагин не показывает.
- Пока 5-часовое окно не начато, API возвращает `resetsAt` на пять часов вперёд; плагин показывает это время как обычный сброс.
- Интерфейс плагина на русском языке; даты в GUI форматируются вручную в русском формате и используют локальный часовой пояс.
- В очень узком окне Desktop пилюля в заголовке может быть скрыта хостом; команда `/go-limits` и палитра команд остаются доступны.
- GUI-часть использует экспериментальный API OpenCode Desktop (контракт `1.22`) и может требовать обновления при изменении контракта в новых версиях OpenCode.
- Плагин не является официальным плагином OpenCode.
