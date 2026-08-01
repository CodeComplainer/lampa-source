# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Что это

Lampa — медиацентр (торренты / онлайн-кинотеатр / IPTV) для ТВ, Android и браузера.
Здесь лежат исходники приложения. Практическая задача — **свои плагины** для LG webOS,
область **только торренты**, онлайн-балансеры не используются.

## Соглашения

- **Комментарии, документация и описания MR — на русском.** Так написана сама Lampa,
  так написаны наши плагины; английские вставки — единственный источник разнобоя.
- **Сообщения коммитов — Conventional Commits на английском**: `feat:`, `fix:`, `docs:`,
  `chore:`, при необходимости с областью — `fix(torrent): …`. Это структурные метаданные,
  их читают инструменты и upstream.
- Стиль кода Lampa: без точек с запятой, отступ 4 пробела, `let` вместо `const`,
  jQuery (`$`) как глобальный. Плагины должны читаться как код самой Lampa.
- Подпись коммитов проверяется хуками из соседнего репозитория
  (`core.hooksPath` → `../lampa-plugins/.githooks`).

## Команды

```bash
npm install          # первая установка
npm run start        # gulp: watch + сборка + browser-sync на http://localhost:3000
npm run debug        # то же, но с inline sourcemaps
npm run test         # vitest, спеки в ./spec и рядом с плагинами
npm run doc          # документация из @doc-комментариев в ./build/doc/index.html
```

Линтера для `src/` нет. Один тест — `npx vitest run spec/seasons_parser.spec.js`
или `npx vitest -t "<название>"`.

Сборка платформ (`npx gulp <task>`): `pack_webos`, `pack_tizen`, `pack_github`
кладут результат в `./build/<платформа>/`; `pack_plugins` собирает все плагины;
`write_manifest` перегенерирует `index/github/assembly.json`.

## Репозитории и ветки

| Remote | Куда |
|---|---|
| `origin` | `yumata/lampa-source` — upstream, пушить нельзя |
| `fork` | `CodeComplainer/lampa-source` — наш форк |

**Рабочая копия живёт на `main`**, который следует за upstream. Наши плагины, `tools/`,
`CLAUDE.md` и `docker-compose.yml` лежат в ней **неотслеживаемыми** и перечислены
в `.git/info/exclude` — поэтому они не видны в `git status`, не попадают в коммиты
и, главное, **не исчезают при переключении веток**.

Ветка `tooling` в форке хранит их копию — это резерв и способ поделиться. После заметных
правок инструментов копию надо обновлять:

```bash
git checkout tooling
git add tools plugins/continue plugins/memory plugins/manager plugins/devtools CLAUDE.md
git commit -m "chore(tools): ..." && git push && git checkout main
```

Если файлы всё же пропали (например, после checkout ветки, где они отслеживаются),
вернуть их неотслеживаемыми:

```bash
git checkout tooling -- tools plugins/continue plugins/memory plugins/manager plugins/devtools CLAUDE.md && git reset
```

Ветки для MR отводятся **от `origin/main`**, чтобы в диффе была одна правка.
`gulpfile.js` и `.gitignore` — настоящие изменения отслеживаемых файлов upstream, они
видны в статусе всегда и в MR попадать не должны; переключение на ветку от `origin/main`
их откатывает, после чего быстрый цикл сборки ломается — восстанавливать так же,
`git checkout tooling -- gulpfile.js .gitignore && git reset`.

После сборки в статусе всплывают скомпилированные `plugins/*/css/style.css`
и `public/css/app.css` — побочный продукт gulp, откатывать перед коммитом:
`git checkout -- plugins public/css/app.css`.

Собранные плагины публикуются из `C:\Work\lampa-plugins` (GitHub Pages) — порядок
публикации описан в CLAUDE.md того репозитория. Локальные адреса, карточки для проверки
и цикл отладки на телевизоре — в `CLAUDE.local.md` (не в git).

## Быстрый цикл для работы над плагином

`npm run start` нужен один раз, чтобы появился и раздавался `build/web/`. Перезапуск
дешёвый (~100 мс), пока существует `build/web/app.js`: chokidar стартует с `ignoreInitial`
и больше не выдаёт событие `add` на каждый файл. Полная цепочка запускается, только когда
`build/web` пуст или реально изменился файл в `src/`/`public/`, и стоит она **1,5–2 минуты** —
поэтому работа над плагином через неё идти не должна.

```bash
node tools/plugin-dev.js <имя> --watch    # 1,5–3 с
```

Собирает `plugins/<имя>/css/*.scss`, роллапит `plugins/<имя>/<имя>.js`, раскрывает
`@@include` и пишет **и** `build/web/plugins/<имя>.js`, **и** `dest/<имя>/<имя>.js` —
результат отдаётся на `http://localhost:3000/plugins/<имя>.js`.

**Папка `plugins/` намеренно исключена из watcher gulp** ([gulpfile.js:273](gulpfile.js:273)).
Пока за ней следили оба, они писали один файл наперегонки: правка запускала двухминутную
цепочку gulp, которая заканчивается копированием `dest/<имя>/<имя>.js` поверх
`build/web/plugins/` ([gulpfile.js:184](gulpfile.js:184)) — и затирала свежий бандл сборкой,
сделанной **до** правки, уже посреди отладки. Отсюда брались бандлы с вызовом функции без её
определения и часы отладки кода, которого в браузере нет. Запись в оба пути из `plugin-dev.js`
закрывает остаток: пересборка `src` по-прежнему копирует, но теперь те же байты.

Подключить плагин в браузере, не трогая интерфейс ТВ (Lampa читает список из localStorage):

```js
localStorage.setItem('plugins', JSON.stringify([{url: 'http://localhost:3000/plugins/devtest.js', status: 1}]))
```

Загрузился ли плагин — по флагу `window.plugin_<имя>_ready`. `plugins/devtest/` существует
ровно для проверки этого цикла.

`docker-compose.yml` поднимает TorrServer (`ghcr.io/yourok/torrserver`) на
`http://localhost:8090`; данные — в игнорируемой `.torrserver/`.

### Настройки переживают чистый профиль браузера

Отладочный браузер стартует с пустым localStorage, то есть каждый раз без парсера, адреса
TorrServer и списка плагинов. `tools/dev-settings.js` цепляется к browser-sync и вставляет
перед `app.js` скрипт, восстанавливающий снимок из `tools/dev-settings.json` (не в git).
Уже заданные ключи не перетираются, поэтому правки в самом приложении переживают перезагрузку.
Снять текущее состояние — `devSettingsSave()` в консоли браузера.

### Отладка на телевизоре

`video.audioTracks` в Chrome не существует, а webOS строит список дорожек из
`webos.sourceInfo` ([video.js:652](src/interaction/player/video.js:652)) — поэтому
**аудиодорожки и субтитры в браузере не проверяются в принципе**, только на устройстве.
Событий `tracks` и `subs` там тоже не бывает: приезжают `webos_tracks` / `webos_subs`.

Штатная «Консоль → Терминал» для этого не годится: проверено, что сервер CUB не пересылает
`terminal_eval` между устройствами аккаунта, канал работает только из их веб-интерфейса.

Вместо этого `plugins/devtools/` открывает канал к dev-серверу: телевизор сам опрашивает его,
выполняет присланное и возвращает результат, попутно отправляя консоль. Один раз подключается
как `http://<ip-ноутбука>:3000/plugins/devtools.js`, дальше весь цикл — одна команда:

```bash
node tools/tv.js --deploy memory
```

Она собирает плагин, переводит телевизор на сборку с этой машины, перезапускает Lampa
и **дожидается**, что плагин действительно загрузился (~10 с). Без ожидания следующая команда
попадает в ещё не загрузившуюся Lampa и отвечает «нет ответа», а это легко принять за поломку.

`--state` показывает экран, карточку, дорожки, субтитры, `params` плеера и запись в памяти
плагина; `--press <селектор>` нажимает за пользователя; `--plugins` — что подключено и откуда;
`--logs` — консоль телевизора; `--local` / `--github` переключают все свои плагины разом;
`--reload`, `--status`. Произвольное выражение — `node tools/tv.js "<js>"`, но лучше именованные
команды: `$(...)` из jQuery bash съедает как подстановку команды.

Канал выполняет присланный код, поэтому ограничен локальной сетью с обеих сторон: плагин
не стартует, если адрес загрузки не приватный, а мост (`tools/tv-bridge.js`) отвечает `403`
остальным. **`devtools` публиковать нельзя.**

## Архитектура сборки

Gulp + Rollup, конфигов кроме `gulpfile.js` нет.

- **Приложение**: задача `merge` роллапит `src/app.js` в один IIFE `dest/app.js` (Rollup + Babel).
  `uglify_task` собирает `dest/app.min.js` и подставляет `{__APP_HASH__}` / `{__APP_BUILD__}`.
  `build_web` копирует результат в `build/web/`.
- **Плагины**: задача `plugins` обходит подкаталоги `plugins/` и для каждого `X` роллапит
  `plugins/X/X.js` → `dest/X/X.js`. **Имя входного файла обязано совпадать с именем папки.**
  SCSS из `plugins/X/css/*.scss` компилируется и минифицируется на месте.
- **`@@include`**: плагины через `gulp-file-include` вшивают CSS прямо в бандл
  (`@@include('../plugins/foo/css/style.css')`) — поэтому плагин это один самодостаточный `.js`.

## Устройство приложения (`src/`)

Точка входа — `src/app.js`. Он связывает модули и ближе к концу собирает глобальный
**`window.Lampa`** примерно из 120 модулей. Это и есть API для плагинов: они обращаются
к `Lampa.Component`, `Lampa.Storage`, `Lampa.Listener`, `Lampa.Manifest` и **не импортируют**
из `src/`.

- `src/core/` — фундамент: `manifest.js` (версии, домены, реестр плагинов через сеттер
  `Manifest.plugins`), `plugins.js` (загрузка внешних плагинов по URL), `storage/`, `account/`,
  `api/`, `platform.js`, `controller.js` (навигация пультом), `component.js`
  (`Component.add(name, class)` — реестр экранов).
- `src/interaction/` — интерфейс: `activity/` (жизненный цикл экранов), `player/`, `settings/`,
  `card.js`, `menu/`, `select.js`, `scroll.js`.
- `src/components/` — функциональные компоненты (например `torrents/parser.js`, покрыт спеками).
- `src/services/`, `src/utils/`, `src/templates/`, `src/lang/` (`ru`/`en` в бандле, остальные
  подгружаются), `src/sass/`.

Полезное про плеер, что стоило времени:

- Плеер и список файлов торрента — **не активности**, а `Modal` поверх карточки. После просмотра
  событие `activity`/`start` не приходит; обновляться надо на `Lampa.Player.listener` `destroy`.
- Канала `Lampa.Listener.follow('player', …)` не существует — события плеера живут на
  отдельном `Lampa.Player.listener`.
- Выбор дорожки и субтитров переносится между сериями через `params` плеера
  (`Video.saveParams` / `setParams`), и на webOS это единственный способ не драться
  с его собственными умолчаниями.

## Устройство плагина

Плагин — самостоятельный `.js`, который Lampa грузит по URL из `Storage.get('plugins')`
(`src/core/plugins.js`). Взаимодействие только через `window.Lampa`. Образцы по возрастанию
сложности: `plugins/iptv`, `plugins/online`, `plugins/snow`.

```js
function startPlugin() {
    if (window.plugin_foo_ready) return   // защита от повторной инициализации, нужна всегда

    window.plugin_foo_ready = true

    Lampa.Manifest.plugins = {type: 'video', name: 'Foo', component: 'foo'}
    Lampa.Component.add('foo', ComponentClass)
}

if (window.appready) startPlugin()
else Lampa.Listener.follow('app', (e) => { if (e.type === 'ready') startPlugin() })
```

Основное из API: `Lampa.Component.add`, `Lampa.Manifest.plugins` (сеттер дописывает),
`Lampa.ContentRows.add` (с 3.0, закрывать проверкой `Lampa.Manifest.app_digital >= 300`),
`Lampa.Storage`, `Lampa.Listener`, `Lampa.SettingsApi`, `Lampa.Lang`, `Lampa.Activity`,
`Lampa.Player`.

Полезно выносить отладочный доступ в `window.__<имя>` — тогда логику можно гонять на живых
данных из консоли, не пересобирая. Чистые функции (разбор, отбор, решения) держать отдельными
модулями с тестами рядом, в основном файле оставлять интерфейс и оркестрацию.

Часть папок в `plugins/` игнорируется (`clear`, `anime`, `trailers` и другие) — чужие
локальные плагины там ожидаемы.

## Прочее

- Версия 3.0 перетряхнула проект, см. [UPGRADE.md](UPGRADE.md); новые API закрывать
  проверкой `Lampa.Manifest.app_digital`.
- Свой разбор названий раздач в `plugins/continue/parse.js` существует потому, что штатный
  `TitleParser` имеет три дыры, а править апстрим мы не можем: `CAMRip`/`TSRip` не
  распознаются, кириллическая «х» в `03х01` даёт первый сезон вместо третьего,
  `HDR10+` не считается за HDR.
