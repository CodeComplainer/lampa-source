/**
 * Быстрая пересборка ОДНОГО плагина.
 *
 * Штатный `npm run start` при любом изменении пересобирает весь app.js и весь Sass
 * (~1.5-2 минуты). Для итераций над плагином это слишком долго — здесь собирается
 * только указанный плагин, обычно за 1-3 секунды.
 *
 * Использование:
 *   node tools/plugin-dev.js <name>          — собрать один раз
 *   node tools/plugin-dev.js <name> --watch  — пересобирать при изменениях
 *
 * Результат кладётся туда же, куда его кладёт gulp — build/web/plugins/<name>.js
 * и dest/<name>/<name>.js, — то есть плагин доступен по
 * http://localhost:3000/plugins/<name>.js
 *
 * Папку plugins gulp намеренно не отслеживает (gulpfile.js:273): пока это делали
 * оба, они писали один файл наперегонки, и цепочка gulp, начавшаяся до правки,
 * затирала свежий бандл своим уже во время отладки.
 */

const rollup = require('rollup')
const babel = require('@rollup/plugin-babel').babel
const commonjs = require('@rollup/plugin-commonjs')
const nodeResolve = require('@rollup/plugin-node-resolve')
const chokidar = require('chokidar')
const sass = require('sass')
const path = require('path')
const fs = require('fs')

const name = process.argv[2]
const watch = process.argv.includes('--watch')

if (!name) {
    console.error('Укажите имя плагина: node tools/plugin-dev.js <name> [--watch]')
    process.exit(1)
}

const pluginDir = path.join('plugins', name)
const input = path.join(pluginDir, name + '.js')
const outDir = path.join('build', 'web', 'plugins')
const outFile = path.join(outDir, name + '.js')

/**
 * Промежуточный каталог gulp.
 *
 * Пишем и туда: задача build_web копирует оттуда все плагины в build/web/plugins
 * при любой пересборке (gulpfile.js:184). Если там останется бандл от прошлой
 * сборки, он затрёт наш — достаточно тронуть что-нибудь в src.
 */
const destDir = path.join('dest', name)
const destFile = path.join(destDir, name + '.js')

if (!fs.existsSync(input)) {
    console.error('Не найден входной файл:', input)
    process.exit(1)
}

/**
 * Эмулирует gulp-file-include с basepath '@file'.
 * В gulp обрабатываемый файл имеет путь <cwd>/<name>/<name>.js, поэтому директивы
 * в плагинах пишутся как '../plugins/<name>/css/style.css'.
 */
function applyIncludes(code) {
    return code.replace(/@@include\(\s*['"](.+?)['"]\s*\)/g, (match, file) => {
        const resolved = path.resolve(process.cwd(), name, file)

        if (!fs.existsSync(resolved)) {
            console.warn('  @@include не найден:', file)
            return ''
        }

        return fs.readFileSync(resolved, 'utf8').trim()
    })
}

/**
 * Компилирует plugins/<name>/css/*.scss рядом с исходником, как это делает gulp,
 * иначе правки стилей не попадут в бандл через @@include.
 */
function buildSass() {
    const cssDir = path.join(pluginDir, 'css')

    if (!fs.existsSync(cssDir)) return

    fs.readdirSync(cssDir).filter(f => f.endsWith('.scss')).forEach(f => {
        try {
            const result = sass.compile(path.join(cssDir, f), { style: 'compressed' })

            fs.writeFileSync(
                path.join(cssDir, f.replace(/\.scss$/, '.css')),
                result.css.replace(/\n/g, '').replace(/"/g, "'")
            )
        }
        catch (e) {
            console.error('[sass fail]', f, e.message)
        }
    })
}

async function build() {
    const started = Date.now()

    try {
        buildSass()

        const bundle = await rollup.rollup({
            input,
            plugins: [
                babel({ babelHelpers: 'bundled', presets: ['@babel/preset-env'] }),
                commonjs,
                nodeResolve
            ],
            onwarn: () => {}
        })

        const { output } = await bundle.generate({ format: 'iife' })

        await bundle.close()

        const code = applyIncludes(output[0].code)

        fs.mkdirSync(outDir, { recursive: true })
        fs.writeFileSync(outFile, code)

        fs.mkdirSync(destDir, { recursive: true })
        fs.writeFileSync(destFile, code)

        console.log(`[ok] ${outFile} (${Date.now() - started} ms, ${code.length} b)`)
    }
    catch (e) {
        console.error('[fail]', e.message)
    }
}

build()

if (watch) {
    console.log('Слежу за', pluginDir)

    let timer

    chokidar.watch(pluginDir, { ignoreInitial: true }).on('all', (event, file) => {
        if (file.endsWith('.css')) return

        clearTimeout(timer)
        timer = setTimeout(build, 300)
    })
}
