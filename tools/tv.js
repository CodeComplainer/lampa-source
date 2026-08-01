#!/usr/bin/env node
/**
 * Выполнить выражение в Lampa на телевизоре.
 *
 *     node tools/tv.js "Lampa.Manifest.app_digital"
 *     node tools/tv.js --logs      консоль телевизора с прошлого запроса
 *     node tools/tv.js --status    подключён ли телевизор
 *     node tools/tv.js --reload    перезапустить Lampa (подхватить пересобранные плагины)
 *
 * Работает в паре с плагином devtools, подключённым на телевизоре, и мостом
 * в dev-сервере (tools/tv-bridge.js).
 */

const http = require('http')
const {spawnSync} = require('child_process')

const PORT = 3000

function call(path, data) {
    return new Promise((resolve, reject) => {
        let payload = JSON.stringify(data || {})

        let req = http.request(
            {
                host: '127.0.0.1',
                port: PORT,
                path: path,
                method: 'POST',
                headers: {'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload)}
            },
            (res) => {
                let raw = ''

                res.on('data', (chunk) => {
                    raw += chunk
                })

                res.on('end', () => {
                    try {
                        resolve(JSON.parse(raw || '{}'))
                    } catch (e) {
                        reject(new Error('нечитаемый ответ: ' + raw.slice(0, 200)))
                    }
                })
            }
        )

        req.on('error', (e) => reject(new Error('dev-сервер не отвечает: ' + e.message)))

        req.end(payload)
    })
}

/**
 * Готовые сценарии.
 *
 * Всё это набиралось руками по многу раз за одну отладку, а в bash ещё и
 * ломалось о `$(...)`: шелл принимал jQuery за подстановку команды. Поэтому
 * частое вынесено в команды, а выражения внутри обходятся без `$`.
 */
const SCENES = {
    /** Что сейчас на экране: карточка, плеер, дорожки, память по тайтлу */
    '--state': `(function(){
        var a = Lampa.Activity.active() || {}
        var card = a.card || a.movie || {}
        var v = Lampa.PlayerVideo.video()
        var playing = document.body.className.indexOf('player--viewing') >= 0
        var hint = document.querySelector('.button--continue__hint')
        var key = card.id ? card.id + ':' + (card.number_of_seasons || card.original_name ? 'tv' : 'movie') : null

        return {
            экран: a.component,
            карточка: card.id ? card.id + ' ' + (card.name || card.title) : null,
            кнопка: hint ? hint.textContent : null,
            играет: playing,
            время: playing && v ? Math.round(v.currentTime) + ' / ' + Math.round(v.duration) : null,
            дорожки: playing && v ? (v.webos_tracks || []).map(function(t){ return t.label + (t.selected ? '  <--' : '') }) : null,
            субтитры: playing && v ? (v.webos_subs || []).map(function(s){ return (s.label || s.title) + (s.selected ? '  <--' : '') }) : null,
            params: playing ? Lampa.PlayerVideo.saveParams() : null,
            память: key ? Lampa.Storage.get('watch_memory', '{}')[key] : null
        }
    })()`,

    /** Список подключённых плагинов с адресами */
    '--plugins': `Lampa.Plugins.get().map(function(p){ return (p.name || 'БЕЗ ИМЕНИ') + '  ::  ' + p.url.replace(/^https?:\\/\\//, '').split('?')[0] })`
}

/** Нажать элемент по селектору — как это делает пульт */
function pressCode(selector) {
    return `(function(){
        var el = document.querySelector(${JSON.stringify(selector)})

        if (!el) return 'не найдено: ' + ${JSON.stringify(selector)}

        el.dispatchEvent(new Event('hover:enter'))

        return 'нажато: ' + ${JSON.stringify(selector)}
    })()`
}

const LOCAL = 'http://192.168.1.113:3000/plugins/'
const REPO = 'https://codecomplainer.github.io/lampa-plugins/'

/**
 * Переключить плагины между локальной сборкой и опубликованной.
 *
 * Без имени файла переключаются все свои — именно это нужно в начале и в конце
 * отладки, а по одному publish ради каждой проверки не нужен вовсе.
 *
 * `devtools.js` не трогаем никогда: он не публикуется и живёт только здесь,
 * а уехав на GitHub, увёз бы с собой и связь с телевизором.
 */
function sourceCode(file, local) {
    let base = local ? LOCAL : REPO

    let pick = file
        ? `list.filter(function(p){ return p.url.indexOf('/' + ${JSON.stringify(file)}) >= 0 })`
        : `list.filter(function(p){ return (p.url.indexOf(${JSON.stringify(LOCAL)}) === 0 || p.url.indexOf(${JSON.stringify(REPO)}) === 0) && p.url.indexOf('devtools.js') === -1 })`

    return `(function(){
        var list = Lampa.Plugins.get()
        var moved = []

        ${pick}.forEach(function(was){
            var name = was.name
            var file = was.url.split('?')[0].split('/').pop()

            Lampa.Plugins.remove(was)
            Lampa.Plugins.add({url: ${JSON.stringify(base)} + file, status: 1, name: name})

            moved.push(file)
        })

        return moved.length ? moved.join(', ') + '  ->  ' + ${JSON.stringify(base)} : 'нечего переключать'
    })()`
}

/**
 * Собрать плагин и дождаться, что телевизор поднялся уже с ним.
 *
 * Это весь цикл отладки: без ожидания следующая команда прилетает в ещё
 * не загрузившуюся Lampa и отвечает «телевизор не ответил», а сборку
 * приходится проверять на глаз.
 */
async function deploy(name) {
    if (!name) {
        console.error('укажите плагин: node tools/tv.js --deploy memory')

        process.exit(1)
    }

    console.log('1/4  сборка ' + name)

    let built = spawnSync(process.execPath, [__dirname + '/plugin-dev.js', name], {encoding: 'utf8'})

    if (built.status !== 0) {
        console.error((built.stdout || '') + (built.stderr || ''))

        process.exit(2)
    }

    console.log('     ' + (built.stdout || '').trim())

    // Со сборкой на GitHub правка бы просто не доехала. Переключаем только
    // когда надо: лишний круг к телевизору и обратно тут не бесплатный.
    let where = await call('/__tv/eval', {
        code: `(function(){ var p = Lampa.Plugins.get().find(function(x){ return x.url.indexOf('/${name}.js') >= 0 }); return p ? p.url : '' })()`
    })

    if ((where.result || '').indexOf(LOCAL) !== 0) {
        console.log('2/4  источник: ' + (await call('/__tv/eval', {code: sourceCode(name + '.js', true)})).result)
    } else {
        console.log('2/4  источник: уже локальный')
    }

    console.log('3/4  перезапуск')

    // Метка живёт только до перезагрузки. Без неё первый же опрос успевает
    // ответить со старой страницы, где флаг плагина ещё стоит, и цикл
    // рапортует об успехе, не дождавшись вообще ничего.
    await call('/__tv/eval', {
        code: 'window.__deploying = true; setTimeout(function(){ window.location.reload(true) }, 300); "ok"'
    })

    console.log('4/4  жду загрузки')

    let started = Date.now()

    // Опрашиваем часто: телевизор поднимается около семи секунд, и ждать
    // лишние две в конце — это четверть всего цикла.
    while (Date.now() - started < 120000) {
        let out = await call('/__tv/eval', {
            code: `(window.plugin_${name}_ready === true && !window.__deploying) ? 'ready' : 'wait'`,
            timeout: 4000
        }).catch(() => ({}))

        if (out.result !== 'ready') {
            await new Promise((r) => setTimeout(r, 300))
        }

        if (out.result === 'ready') {
            console.log('     готово за ' + Math.round((Date.now() - started) / 1000) + ' с')

            return
        }
    }

    console.error('плагин так и не поднялся — посмотрите node tools/tv.js --logs')

    process.exit(3)
}

const USAGE = `использование: node tools/tv.js <команда>

  "<выражение>"        выполнить JS на телевизоре
  --deploy <плагин>    собрать, залить на телевизор и дождаться загрузки
  --state              что сейчас на экране: карточка, плеер, дорожки, память
  --plugins            подключённые плагины и их адреса
  --press <селектор>   нажать элемент, например --press .button--continue
  --local [файл.js]    переключить на сборку с этой машины (без имени — все свои)
  --github [файл.js]   вернуть на опубликованную версию (без имени — все свои)
  --logs               консоль телевизора с прошлого запроса
  --status             подключён ли телевизор
  --reload             перезапустить Lampa`

async function main() {
    let argv = process.argv.slice(2)
    let arg = argv.join(' ').trim()

    if (!arg || arg === '--help') {
        console.log(USAGE)

        process.exit(arg ? 0 : 1)
    }

    if (argv[0] === '--deploy') return deploy(argv[1])

    if (SCENES[argv[0]]) arg = SCENES[argv[0]]
    else if (argv[0] === '--press') arg = pressCode(argv.slice(1).join(' '))
    else if (argv[0] === '--local') arg = sourceCode(argv[1], true)
    else if (argv[0] === '--github') arg = sourceCode(argv[1], false)

    if (arg === '--logs') {
        let out = await call('/__tv/logs')

        console.log(out.lines && out.lines.length ? out.lines.join('\n') : '(пусто)')

        return
    }

    // Ответ отправляем до перезагрузки: иначе страница умирает вместе
    // с незавершённым запросом, и вызов выглядит как обрыв связи.
    if (arg === '--reload') {
        await call('/__tv/eval', {
            code: 'setTimeout(function(){ window.location.reload(true) }, 300); "reloading"'
        })

        console.log('перезапуск отправлен')

        return
    }

    if (arg === '--status') {
        console.log(JSON.stringify(await call('/__tv/status'), null, 2))

        return
    }

    let out = await call('/__tv/eval', {code: arg})

    if (out.error) {
        console.error(out.error)

        process.exit(2)
    }

    console.log(typeof out.result === 'string' ? out.result : JSON.stringify(out.result, null, 2))
}

main().catch((e) => {
    console.error(e.message)

    process.exit(1)
})
