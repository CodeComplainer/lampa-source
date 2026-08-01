/**
 * Настройки локальной Lampa, переживающие перезапуск браузера.
 *
 * Отладочный браузер стартует с чистым профилем, поэтому localStorage каждый раз
 * пуст: ни парсера торрентов, ни адреса TorrServer, ни списка подключённых
 * плагинов — и перед каждой проверкой всё приходится настраивать заново.
 *
 * Снимок лежит рядом в dev-settings.json и подставляется при загрузке страницы.
 * Файл не в git: там локальные адреса и, возможно, токен аккаунта.
 *
 * Снять текущее состояние в файл — из консоли браузера:
 *
 *     devSettingsSave()
 */

const fs = require('fs')
const path = require('path')

const FILE = path.join(__dirname, 'dev-settings.json')

/** Отдельный адрес, чтобы не столкнуться с файлами самой Lampa */
const ENDPOINT = '/__dev-settings.js'

const TAG = '<script src="' + ENDPOINT + '"></script>'

function read() {
    try {
        return JSON.parse(fs.readFileSync(FILE, 'utf8'))
    } catch (e) {
        return {}
    }
}

/**
 * Скрипт, который выполняется в странице до app.js.
 */
function client(saved) {
    return `(function(){
    var saved = ${JSON.stringify(saved)}

    // Уже заданное не трогаем: правки, сделанные в самом приложении, должны
    // пережить перезагрузку страницы и только потом попасть в снимок.
    for(var key in saved){
        if(localStorage.getItem(key) === null) localStorage.setItem(key, saved[key])
    }

    window.devSettingsSave = function(){
        var dump = {}

        for(var i = 0; i < localStorage.length; i++){
            var key = localStorage.key(i)

            dump[key] = localStorage.getItem(key)
        }

        return fetch('${ENDPOINT}', {method: 'POST', body: JSON.stringify(dump)}).then(function(r){
            return r.text()
        })
    }
})()`
}

function save(req, res) {
    let body = ''

    req.on('data', (chunk) => {
        body += chunk
    })

    req.on('end', () => {
        try {
            let dump = JSON.parse(body)

            fs.writeFileSync(FILE, JSON.stringify(dump, null, 4))

            console.log('Dev settings saved:', Object.keys(dump).length, 'keys')

            res.end('saved ' + Object.keys(dump).length)
        } catch (e) {
            res.statusCode = 400

            res.end('bad json: ' + e.message)
        }
    })
}

/**
 * @param {string} webRoot - каталог, который раздаёт browser-sync
 */
function create(webRoot) {
    const INDEX = path.join(webRoot, 'index.html')

    /**
     * Страницу отдаём сами, со вставленным тегом.
     *
     * Штатный rewriteRules у browser-sync здесь не срабатывает, а промахнуться
     * нельзя: скрипт обязан выполниться раньше app.js — приложение читает
     * настройки при старте, позже подставлять уже поздно.
     */
    function index(res) {
        let html = fs.readFileSync(INDEX, 'utf8').replace('<head>', '<head>\n    ' + TAG)

        res.setHeader('Content-Type', 'text/html; charset=UTF-8')
        res.setHeader('Cache-Control', 'no-store')

        res.end(html)
    }

    return function middleware(req, res, next) {
        let url = req.url.split('?')[0]

        if (url === ENDPOINT) {
            if (req.method === 'POST') return save(req, res)

            res.setHeader('Content-Type', 'application/javascript')
            res.setHeader('Cache-Control', 'no-store')

            return res.end(client(read()))
        }

        if (url === '/' || url === '/index.html') {
            try {
                return index(res)
            } catch (e) {
                // сборки ещё нет — пусть отвечает статика со своей ошибкой
            }
        }

        next()
    }
}

module.exports = {create}
