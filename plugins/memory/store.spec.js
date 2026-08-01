import {describe, expect, it} from 'vitest'
import store from './store'

/**
 * Подмена Lampa.Storage с той же семантикой вытеснения: cache() удаляет
 * ключи в порядке вставки, а не по давности обращения.
 */
function fakeStorage(initial) {
    let data = Object.assign({}, initial)

    return {
        cache(name, max, empty) {
            let value = data[name] === undefined ? JSON.parse(JSON.stringify(empty)) : data[name]

            let keys = Object.keys(value)

            if (keys.length > max) {
                keys.slice(0, keys.length - max).forEach((key) => {
                    delete value[key]
                })
            }

            data[name] = value

            return value
        },
        set(name, value) {
            data[name] = value
        },
        field() {
            return ''
        },
        dump() {
            return data
        }
    }
}

const SERIES = {id: 10, original_name: 'Series Name', number_of_seasons: 2}
const MOVIE = {id: 20, original_title: 'Movie Name'}

describe('cardID', () => {
    it('различает сериал и фильм с одинаковым id', () => {
        expect(store.cardID({id: 7, original_name: 'Series Name'})).toBe('7:tv')
        expect(store.cardID({id: 7, original_title: 'Movie Name'})).toBe('7:movie')
    })

    it('без id ключа нет', () => {
        expect(store.cardID({original_name: 'Series Name'})).toBe(null)
        expect(store.cardID(null)).toBe(null)
    })
})

describe('запись и чтение', () => {
    it('возвращает null для незнакомой карточки', () => {
        let memory = store.create(fakeStorage())

        expect(memory.get(SERIES)).toBe(null)
    })

    it('дописывает поля, не затирая прежние', () => {
        let memory = store.create(fakeStorage())

        memory.set(SERIES, {q: 'Other Name'})
        memory.set(SERIES, {a: {l: 'rus', n: 'studio one'}})

        let rec = memory.get(SERIES)

        expect(rec.q).toBe('Other Name')
        expect(rec.a).toEqual({l: 'rus', n: 'studio one'})
    })

    it('сериал и фильм с одним id не смешиваются', () => {
        let memory = store.create(fakeStorage())

        memory.set({id: 7, original_name: 'Series Name'}, {q: 'series query'})
        memory.set({id: 7, original_title: 'Movie Name'}, {q: 'movie query'})

        expect(memory.get({id: 7, original_name: 'Series Name'}).q).toBe('series query')
        expect(memory.get({id: 7, original_title: 'Movie Name'}).q).toBe('movie query')
    })
})

describe('вытеснение', () => {
    function fill(memory, count) {
        for (let i = 1; i <= count; i++) memory.set({id: i, original_title: 'Movie Name'}, {q: 'q' + i})
    }

    it('держит потолок', () => {
        let storage = fakeStorage()
        let memory = store.create(storage)

        fill(memory, store.LIMIT + 10)

        expect(Object.keys(storage.cache(store.KEY, store.LIMIT, {})).length).toBe(store.LIMIT)
    })

    it('чтение спасает запись от вытеснения', () => {
        let memory = store.create(fakeStorage())

        fill(memory, store.LIMIT)

        // первая запись — кандидат на вылет, но к ней вернулись
        memory.get({id: 1, original_title: 'Movie Name'})

        memory.set({id: 999, original_title: 'Movie Name'}, {q: 'fresh'})

        expect(memory.get({id: 1, original_title: 'Movie Name'})).not.toBe(null)
        expect(memory.get({id: 2, original_title: 'Movie Name'})).toBe(null)
    })
})

describe('перенос старых ключей', () => {
    it('качество из continue_last не путается с названием', () => {
        let storage = fakeStorage({
            continue_last: {'10:tv': {v: 'studio one', q: 1080, t: 5}}
        })

        let memory = store.create(storage)

        memory.migrate()

        let rec = memory.get(SERIES)

        expect(rec.r).toBe(1080)
        expect(rec.v).toBe('studio one')
        expect(rec.q).toBe(undefined)
    })

    it('дорожка переезжает из audio_tracks', () => {
        let storage = fakeStorage({
            audio_tracks: {'20:movie': {l: 'rus', n: 'studio one', t: 5}}
        })

        let memory = store.create(storage)

        memory.migrate()

        expect(memory.get(MOVIE).a).toEqual({l: 'rus', n: 'studio one'})
    })

    it('старые ключи после переноса пустые, повтор ничего не делает', () => {
        let storage = fakeStorage({
            continue_last: {'10:tv': {v: 'studio one', q: 720, t: 5}},
            audio_tracks: {'10:tv': {l: 'rus', n: 'studio one', t: 5}}
        })

        let memory = store.create(storage)

        expect(memory.migrate()).toBe(2)
        expect(memory.migrate()).toBe(0)
        expect(storage.dump().continue_last).toEqual({})
        expect(storage.dump().audio_tracks).toEqual({})
    })

    it('уже накопленное не затирается старыми данными', () => {
        let storage = fakeStorage({
            continue_last: {'10:tv': {v: 'studio two', q: 720, t: 1}}
        })

        let memory = store.create(storage)

        memory.set(SERIES, {v: 'studio one'})
        memory.migrate()

        expect(memory.get(SERIES).v).toBe('studio one')
        expect(memory.get(SERIES).r).toBe(720)
    })
})
