/**
 * Мост к Lampa на телевизоре по локальной сети.
 *
 * Отлаживать плагин на webOS вслепую невозможно: консоли нет, а половина
 * поведения (нативный плеер, аудиодорожки, скорость) в браузере не
 * воспроизводится. Штатная «Консоль → Терминал» CUB для этого не годится:
 * проверено — сообщения `terminal_eval` между устройствами аккаунта сервер
 * не пересылает, канал работает только со стороны их веб-интерфейса.
 *
 * Поэтому телевизор сам ходит к нам: плагин devtools опрашивает dev-сервер,
 * получает выражение, выполняет и возвращает результат. Вебсокет не нужен —
 * обычные HTTP-запросы проходят там, где вебсокет может не пройти, и не
 * требуют зависимостей.
 *
 *     node tools/tv.js "Lampa.Manifest.app_digital"
 *     node tools/tv.js --logs
 */

/** Сколько держим запрос телевизора, если команд для него нет */
const HOLD = 25000

/** Сколько ждём ответ на выражение */
const ANSWER = 30000

/** Сколько строк консоли храним */
const LOGS = 300

let queue = []
let waiters = []
let answers = {}
let logs = []
let devices = {}

function nextId() {
    return 'c' + (nextId.counter = (nextId.counter || 0) + 1) + '-' + process.hrtime.bigint()
}

function body(req) {
    return new Promise((resolve) => {
        let raw = ''

        req.on('data', (chunk) => {
            raw += chunk
        })

        req.on('end', () => {
            try {
                resolve(JSON.parse(raw || '{}'))
            } catch (e) {
                resolve({})
            }
        })
    })
}

function json(res, data, code) {
    res.statusCode = code || 200

    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')

    // Плагин грузится с этого же адреса, но Lampa на телевизоре может быть
    // открыта с другого источника — без заголовка запрос не уйдёт.
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

    res.end(JSON.stringify(data))
}

/** Отдать команду первому ожидающему телевизору, если он есть */
function pump() {
    while (queue.length && waiters.length) {
        let waiter = waiters.shift()

        clearTimeout(waiter.timer)

        json(waiter.res, {command: queue.shift()})
    }
}

const ROUTES = {
    /** Телевизор спрашивает, есть ли для него работа */
    '/__tv/poll': async (req, res) => {
        let data = await body(req)

        devices[data.device || 'unknown'] = {seen: Date.now(), info: data.info || null}

        if (queue.length) return json(res, {command: queue.shift()})

        let waiter = {res: res}

        waiter.timer = setTimeout(() => {
            waiters = waiters.filter((w) => w !== waiter)

            json(res, {})
        }, HOLD)

        waiters.push(waiter)
    },

    /** Телевизор принёс результат */
    '/__tv/result': async (req, res) => {
        let data = await body(req)
        let waiting = answers[data.id]

        if (waiting) {
            delete answers[data.id]

            clearTimeout(waiting.timer)

            json(waiting.res, data)
        }

        json(res, {ok: true})
    },

    /** Телевизор шлёт консоль */
    '/__tv/log': async (req, res) => {
        let data = await body(req)

        ;(data.lines || []).forEach((line) => logs.push(line))

        if (logs.length > LOGS) logs = logs.slice(-LOGS)

        json(res, {ok: true})
    },

    /** Мы просим выполнить выражение и ждём ответ */
    '/__tv/eval': async (req, res) => {
        let data = await body(req)

        if (!data.code) return json(res, {error: 'no code'}, 400)

        let id = nextId()

        queue.push({id: id, code: data.code})

        let waiting = {res: res}

        waiting.timer = setTimeout(() => {
            delete answers[id]

            queue = queue.filter((c) => c.id !== id)

            json(res, {error: 'телевизор не ответил — плагин devtools не загружен?'}, 504)
        }, data.timeout || ANSWER)

        answers[id] = waiting

        pump()
    },

    '/__tv/logs': async (req, res) => {
        json(res, {lines: logs})

        logs = []
    },

    '/__tv/status': async (req, res) => {
        json(res, {devices: devices, queued: queue.length, waiting: waiters.length})
    }
}

/**
 * Только своя сеть.
 *
 * Мост выполняет произвольный код на подключённом устройстве, а dev-сервер
 * слушает на всех интерфейсах — значит доступ обязан быть ограничен здесь,
 * а не надеждой на настройки роутера.
 */
function isLocal(address) {
    let ip = (address || '').replace(/^::ffff:/, '')

    if (ip === '::1' || ip === '127.0.0.1') return true

    let parts = ip.match(/^(\d+)\.(\d+)\.\d+\.\d+$/)

    if (!parts) return false

    let a = parseInt(parts[1], 10)
    let b = parseInt(parts[2], 10)

    if (a === 127 || a === 10) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true

    return false
}

function middleware(req, res, next) {
    let url = req.url.split('?')[0]
    let route = ROUTES[url]

    if (!route) return next()

    if (!isLocal(req.socket && req.socket.remoteAddress)) {
        res.statusCode = 403

        return res.end('local network only')
    }

    if (req.method === 'OPTIONS') return json(res, {})

    route(req, res).catch((e) => json(res, {error: e.message}, 500))
}

module.exports = {middleware}
