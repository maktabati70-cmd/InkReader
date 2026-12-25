import { makeBook } from './foliate/view.js'
import { Overlayer } from './foliate/overlayer.js'

const $ = s => document.querySelector(s)
const A = window.Android || null          // native bridge (absent in a desktop browser)
const ROOT = new URL('./', location.href).href
const VERSION = '1.5.1'

// ---------- storage ----------
const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d } catch { return d } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { toast('تعذر الحفظ: مساحة التخزين ممتلئة') } },
}
const DEFAULTS = { theme: 'paper', font: 'book', size: 110, lh: 1.7, gap: 'm', justify: true, bold: 0, cols: 'two',
    grain: 1, flash: 0, contrast: 1.15, gray: true, vol: true, autoScan: true, openLast: false, light: null, rotLock: false,
    align: 'justify', side: 6, vmar: 40, indent: 'book', pspace: 'book', flow: 'paginated', day: 'paper', night: 'inknight', warm: 0, warmN: 30, dim: 0, tcon: 100, eink: true, front: true, turnFx: 'wipe', trFrom: 'auto', trTo: 'ar', trEngine: 'auto', lookSaved: null, autoLight: false, autoNight: false, nightFrom: 20, nightTo: 6, zoomMode: 'fit-page', spread: 'auto' }
const S = { ...DEFAULTS, ...LS.get('settings', {}) }
if (S.day === 'color' && S.theme !== 'color') S.day = 'paper'
if (S.justify === false && !LS.get('settings', {}).align) S.align = 'start'
let books = LS.get('books', [])
let folders = LS.get('folders', [])
const saveSettings = () => LS.set('settings', S)
const saveBooks = () => { LS.set('books', books); if (typeof day !== 'undefined') LS.set('day', day) }
let saveT
const saveSoon = () => { clearTimeout(saveT); saveT = setTimeout(saveBooks, 800) }

// calibrated: day text 11-13:1, night 6-9:1 (WCAG ratio), secondary text 3-4.6:1; night text never pure white (no halation)
const THEMES = {
    color:    { bg: '#ffffff', fg: '#1d1d1f', mut: '#6e6e73', hl: '#000000', sel: 'rgba(26,100,200,.25)', name: 'نهاري ملون', day: true },
    paper:    { bg: '#e5e3dc', fg: '#1d1c1a', mut: '#656461', hl: '#040303', sel: 'rgba(4,3,3,.28)', name: 'ورق الحبر', day: true },
    sepia:    { bg: '#e7dbc1', fg: '#2f2417', mut: '#6a604e', hl: '#1c1206', sel: 'rgba(28,18,6,.28)', name: 'سيبيا', day: true },
    charcoal: { bg: '#23221f', fg: '#c7c3b8', mut: '#7a7871', hl: '#e4e0d3', sel: 'rgba(228,224,211,.28)', name: 'حبر فحمي' },
    black:    { bg: '#000000', fg: '#a5a5a5', mut: '#626262', hl: '#c0c0c0', sel: 'rgba(192,192,192,.28)', name: 'أسود' },
    inknight: { bg: '#1a1917', fg: '#a0998c', mut: '#68655c', hl: '#c3bbab', sel: 'rgba(195,187,171,.28)', name: 'حبر الليل' },
    amber:    { bg: '#14100b', fg: '#bb8e5a', mut: '#775b3a', hl: '#e4ad6d', sel: 'rgba(228,173,109,.28)', name: 'كهرماني' },
    twilight: { bg: '#292d35', fg: '#c2c6ce', mut: '#7f838b', hl: '#e2e6ee', sel: 'rgba(226,230,238,.28)', name: 'الشفق' },
    console:  { bg: '#0b0f0b', fg: '#83ab7d', mut: '#516a4d', hl: '#9bcb95', sel: 'rgba(155,203,149,.28)', name: 'كونسول' },
}
const isDay = t => !!THEMES[t]?.day
const GRAY = new Set(['paper', 'charcoal', 'black', 'inknight'])
const warmNow = () => isDay(S.theme) ? S.warm : S.warmN
if (!THEMES[S.theme]) S.theme = 'paper'

// ---------- covers (IndexedDB) ----------
const idb = new Promise((res, rej) => {
    const r = indexedDB.open('ink', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('covers')
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
})
const store = async mode => (await idb).transaction('covers', mode).objectStore('covers')
const coverGet = async id => { try { const s = await store('readonly'); return await new Promise(r => { const q = s.get(id); q.onsuccess = () => r(q.result); q.onerror = () => r(null) }) } catch { return null } }
const coverPut = async (id, v) => { try { (await store('readwrite')).put(v, id) } catch {} }
const coverDel = async id => { try { (await store('readwrite')).delete(id) } catch {} }

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const hid = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + s.length.toString(36) }
const b64u = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const isAr = s => /[؀-ۿ]/.test(s || '')
const EXT = { pdf: 'PDF', epub: 'EPUB', mobi: 'MOBI', prc: 'MOBI', azw: 'AZW', azw3: 'AZW3', fb2: 'FB2', fbz: 'FBZ', cbz: 'CBZ', txt: 'TXT' }
const fmtOf = n => { n = n.toLowerCase(); if (n.endsWith('.fb2.zip')) return 'FBZ'; return EXT[(n.match(/\.([a-z0-9]+)$/) || [])[1]] || '' }
const countAr = (n, one, two, few, many) => n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`
const booksWord = n => countAr(n, 'كتاب واحد', 'كتابان', 'كتب', 'كتابا')
const langStr = x => !x ? '' : typeof x === 'string' ? x : Object.values(x)[0] || ''
const authorStr = a => Array.isArray(a) ? a.map(authorStr).filter(Boolean).join('، ') : typeof a === 'string' ? a : langStr(a?.name)
const norm = s => s.normalize('NFKC').replace(/[ً-ٰٟـ]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase()
const fmtSize = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' م.ب' : Math.max(1, Math.round(n / 1e3)) + ' ك.ب'

let toastT
function toast(msg, ms = 2600) {
    const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden')
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), ms)
}
function busy(on, text = '', sub = '') {
    $('#busy').classList.toggle('hidden', !on)
    $('#busy-text').textContent = text; $('#busy-sub').textContent = sub
}
function modal(html, onBind) {
    $('#modal-box').innerHTML = html
    $('#modal').classList.remove('hidden')
    onBind?.($('#modal-box'))
}
const closeModal = () => $('#modal').classList.add('hidden')
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal() })
const openUrl = u => A ? A.openUrl(u) : window.open(u, '_blank')
const copyText = t => { if (A) A.copy(t); else navigator.clipboard?.writeText(t); toast('نُسخ النص') }

// ---------- theme / chrome ----------
function applyTheme() {
    document.documentElement.dataset.theme = S.theme
    document.documentElement.dataset.dark = isDay(S.theme) ? '0' : '1'
    const op = [0, .10, .18, .28][S.grain] * (isDay(S.theme) ? 1 : .55)
    const show = (id, o) => { const el = $(id); el.style.opacity = o; el.style.display = o > 0 ? '' : 'none' }
    show('#grain', op)
    // frontlight warmth (amber, cuts blue) and extra dimming below the system minimum
    show('#warmlayer', (warmNow() / 100) * .5)
    // e-paper simulation: 16 grey levels like an e-ink panel, on the grey modes only
    wrapFilter()
    show('#frontlight', S.front ? 1 : 0)
    show('#dimlayer', ((S.dim + (S.autoLight ? luxDim : 0)) / 100) * .85)
    pdfLook()
    $('#btn-color').classList.toggle('on', S.theme === 'color')
    A?.setBg(THEMES[S.theme].bg)
}
// ambient light (native light sensor): brightness follows the room, on a log scale like the eye
function applyAutoLight() {
    A?.setAutoLight?.(!!(S.autoLight && view))
    if (!S.autoLight && view) A?.setBrightness(S.light == null ? -1 : S.light / 100)
}
let luxDim = 0
function onLux(lux) {
    if (!S.autoLight || !view) return
    const b = Math.min(1, Math.max(.03, Math.log10(lux + 1) / 3.3))
    A?.setBrightness(b)
    const extra = lux < 2 ? 25 : lux < 8 ? 10 : 0
    if (extra !== luxDim) { luxDim = extra; const o = ((S.dim + luxDim) / 100) * .85; $('#dimlayer').style.opacity = o; $('#dimlayer').style.display = o > 0 ? '' : 'none' }
}
// automatic night: switches once when the clock crosses the start or end hour, so a manual change sticks until then
let autoWas = null
function autoNightTick() {
    if (!S.autoNight) { autoWas = null; return }
    const h = new Date().getHours(), from = S.nightFrom, to = S.nightTo
    const night = from > to ? (h >= from || h < to) : (h >= from && h < to)
    if (night === autoWas) return
    autoWas = night
    if (night === isDay(S.theme)) {
        if (night) { S.day = S.theme; S.theme = S.night } else { S.night = S.theme; S.theme = S.day }
        saveSettings(); applyTheme(); applyRenderer()
    }
}
setInterval(autoNightTick, 60000)

// ---------- home pages: the library and "my world" (shelves only) ----------
let homePage = 'library'
function showHome() {
    $('#library').classList.toggle('hidden', homePage !== 'library')
    $('#world').classList.toggle('hidden', homePage !== 'world')
}
function hideHome() { $('#library').classList.add('hidden'); $('#world').classList.add('hidden') }
function goHome(page) { homePage = page; showHome(); (page === 'world' ? $('#world') : $('#library')).scrollTop = 0 }

// ---------- files ----------
const memFiles = new Map() // browser fallback only
async function loadFile(b) {
    if (memFiles.has(b.id)) return memFiles.get(b.id)
    if (!A) throw new Error('الملف غير متاح في هذه الجلسة، أضفه من جديد')
    const res = await fetch(`/book/${b64u(b.uri)}`)
    if (res.status === 404) throw new Error('الملف غير موجود: ربما نُقل أو حُذف من الجهاز، أو سُحبت صلاحية الوصول إليه')
    if (!res.ok) throw new Error('تعذر قراءة الملف (' + res.status + ')')
    const blob = await res.blob()
    if (!blob.size) throw new Error('الملف فارغ')
    return new File([blob], b.name)
}

async function txtToFB2(file) {
    const buf = await file.arrayBuffer()
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf) }
    catch { text = new TextDecoder('windows-1256').decode(buf) }
    text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
    const blocks = (/\n[ \t]*\n/.test(text) ? text.split(/\n[ \t]*\n+/) : text.split('\n'))
        .map(s => s.trim().replace(/\s*\n\s*/g, ' ')).filter(Boolean)
    if (!blocks.length) throw new Error('الملف النصي فارغ')
    const head = /^(الفصل|الباب|المبحث|المقدمة|مقدمة|الخاتمة|خاتمة|الجزء|القسم|chapter|part)(\s|$|[:：.\-])/i
    const sections = []
    let cur = null
    for (const b of blocks) {
        const isHead = head.test(b) && b.length < 90
        if (isHead || !cur || cur.ps.length >= 150) {
            cur = { title: isHead ? b : null, ps: [] }
            sections.push(cur)
            if (isHead) continue
        }
        cur.ps.push(b)
    }
    const x = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const title = file.name.replace(/\.txt$/i, '')
    const body = sections.map(s => `<section>${s.title ? `<title><p>${x(s.title)}</p></title>` : ''}${s.ps.map(p => `<p>${x(p)}</p>`).join('')}</section>`).join('')
    const xml = `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><book-title>${x(title)}</book-title><lang>${isAr(text.slice(0, 4000)) ? 'ar' : 'en'}</lang></title-info></description><body>${body}</body></FictionBook>`
    return new File([xml], title + '.fb2', { type: 'application/x-fictionbook+xml' })
}

async function bookFromRecord(b) {
    let file = await loadFile(b)
    if (typeof stage === 'string' && b === cur0) stage = `تحليل ملف ${b.fmt} (${fmtSize(file.size)})`
    if (b.fmt === 'TXT') file = await txtToFB2(file)
    try { return await makeBook(file) }
    catch (e) {
        if (/^(MOBI|AZW|AZW3)$/.test(b.fmt)) throw new Error('تعذر فتح الملف. إن كان من متجر أمازون فهو غالبا محمي بنظام DRM ولا يفتح إلا في تطبيق Kindle.')
        throw e
    }
}

async function thumb(blob) {
    try {
        const bmp = await createImageBitmap(blob)
        const w = 260, h = Math.round(bmp.height * w / bmp.width)
        const c = document.createElement('canvas'); c.width = w; c.height = Math.min(h, 520)
        c.getContext('2d').drawImage(bmp, 0, 0, w, h)
        return c.toDataURL('image/jpeg', .72)
    } catch { return null }
}

// ---------- library ----------
let shelves = LS.get('shelves', [])           // [{id, name}]
let hiddenIds = LS.get('hidden', [])          // books the user removed; scans won't bring them back
const today = () => new Date().toISOString().slice(0, 10)
let day = LS.get('day', { d: today(), ms: 0 })
const saveShelves = () => LS.set('shelves', shelves)
const lib = { tab: 'all', view: LS.get('view', 'grid'), q: '' }
const fmtMin = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m} د` : `${Math.floor(m / 60)} س ${m % 60} د` }
const fmtDate = t => t ? new Date(t).toLocaleDateString('ar-SY-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'
const pct = b => Math.round((b.frac || 0) * 100)
const isDone = b => b.finished || (b.frac || 0) >= .985
const isReading = b => !isDone(b) && b.opened && (b.frac || 0) > 0

function addFiles(list, { quiet } = {}) {
    let n = 0
    for (const f of list) {
        const fmt = fmtOf(f.name || '')
        if (!fmt) continue
        const id = hid(f.uri)
        const old = books.find(b => b.id === id || (b.name === f.name && b.size === f.size))
        if (old) { if (old.missing && old.uri === f.uri) old.missing = false; continue }
        if (hiddenIds.includes(id)) continue
        books.push({ id, uri: f.uri, name: f.name, size: f.size || 0, path: f.path || '', fmt,
            title: f.name.replace(/\.[^.]+$/, '').replace(/\.fb2$/i, '').replace(/[_]+/g, ' '),
            author: '', added: Date.now() + n, opened: 0, frac: 0, meta: 0, marks: [], notes: [], shelves: [] })
        n++
    }
    saveBooks(); renderLib()
    if (!quiet || n) toast(n ? `أضيف ${booksWord(n)}` : 'لا كتب جديدة: الملفات موجودة أو بصيغة غير مدعومة')
    metaQueue()
    return n
}

let metaRunning = false
async function metaQueue() {
    if (metaRunning) return
    metaRunning = true
    try {
        for (const b of books) {
            if (b.meta || b.missing || view) continue
            try {
                if (b.size > 150e6 || b.fmt === 'TXT') { b.meta = 1; continue }
                const book = await bookFromRecord(b)
                const md = book.metadata || {}
                const t = langStr(md.title).trim()
                if (t && !(b.fmt === 'PDF' && /^(microsoft|untitled|document|بلا عنوان)|\.(docx?|pdf)$/i.test(t)) && b.fmt !== 'CBZ') b.title = t
                b.author = authorStr(md.author)
                const blob = await book.getCover?.()
                if (blob) { const url = await thumb(blob); if (url) await coverPut(b.id, url) }
                book.destroy?.()
                b.meta = 1
            } catch (e) { b.meta = -1; b.err = String(e?.message || e).slice(0, 200) }
            saveBooks()
            if (!view) updateCard(b)
            await new Promise(r => setTimeout(r, 40))
        }
        if (!view) renderLib()
    } finally { metaRunning = false }
}

const coverHTML = b => `<div class="cover-ph" data-cover="${b.id}"><span>${b.fmt}</span><b>${esc(b.title)}</b><span>${esc(b.author || '')}</span></div>`
function fillCovers(root) {
    if (!root) return
    for (const el of root.querySelectorAll('[data-cover]'))
        coverGet(el.dataset.cover).then(url => {
            if (!url || !el.isConnected) return
            const img = new Image(); img.src = url; img.alt = ''; img.className = 'cover'
            el.replaceWith(img)
        })
}

function cardHTML(b) {
    const tag = b.missing ? '<span class="tag ghost">مفقود</span>' : isDone(b) ? '<span class="tag ghost">أنهيته</span>' : !b.opened ? '<span class="tag">جديد</span>' : ''
    const sub = b.missing ? 'الملف غير موجود' : b.meta === -1 ? 'تعذرت قراءته' : isDone(b) ? 'مقروء' : b.opened ? `${pct(b)}%` : b.fmt
    return `<div class="book ${b.missing ? 'missing' : ''}" data-id="${b.id}">
        <div style="position:relative">${tag}${b.pinned ? '<span class="pin"><svg class="i"><use href="#i-pin"/></svg></span>' : ''}${coverHTML(b)}</div>
        <div><div class="t">${esc(b.title)}</div>${b.author ? `<div class="a ell">${esc(b.author)}</div>` : ''}
        ${b.opened && !isDone(b) && lib.view === 'grid' ? `<div class="prog"><i style="width:${pct(b)}%"></i></div>` : ''}
        ${lib.view === 'grid' ? `<div class="meta"><span>${sub}</span><button class="flat more" data-more="${b.id}" aria-label="خيارات الكتاب"><svg class="i"><use href="#i-more"/></svg></button></div>` : ''}</div>
        ${lib.view === 'list' ? `<div class="row"><div class="lm">${sub}<br>${b.opened ? fmtDate(b.opened) : fmtSize(b.size)}</div><button class="flat more" data-more="${b.id}" aria-label="خيارات الكتاب"><svg class="i"><use href="#i-more"/></svg></button></div>` : ''}
    </div>`
}
function updateCard(b) {
    const el = $('#grid').querySelector(`.book[data-id="${b.id}"]`)
    if (!el) return
    el.insertAdjacentHTML('afterend', cardHTML(b))
    const nu = el.nextElementSibling
    el.remove(); fillCovers(nu)
}

const TABS = [
    ['all', 'الكل', () => true],
    ['reading', 'أقرؤها الآن', isReading],
    ['new', 'لم أبدأها', b => !b.opened],
    ['done', 'أنهيتها', isDone],
    ['pinned', 'المثبتة', b => b.pinned],
]
function tabFilter(tab) {
    const t = TABS.find(x => x[0] === tab)
    if (t) return t[2]
    return b => b.shelves?.includes(tab)
}

function renderToday() {
    if (day.d !== today()) day = { d: today(), ms: 0 }
    const total = books.length
    $('#today').textContent = total ? `${booksWord(total)} في المكتبة${day.ms > 60000 ? `، قرأت اليوم ${fmtMin(day.ms)}` : ''}` : ''
}

function lastRead() {
    return books.filter(b => b.opened && !b.missing && !isDone(b)).sort((a, b) => b.opened - a.opened)[0]
        || books.filter(b => b.opened && !b.missing).sort((a, b) => b.opened - a.opened)[0]
}
function renderHero() {
    const last = lastRead()
    const hero = $('#hero')
    if (!last || lib.q) return hero.classList.add('hidden')
    hero.classList.remove('hidden')
    const where = last.page ? `صفحة ${last.page} من ${last.total}` : `${pct(last)}% من الكتاب`
    hero.innerHTML = `<div class="stack">${coverHTML(last)}</div>
        <div style="min-width:0">
            <div class="h-title">${esc(last.title)}</div>
            ${last.author ? `<div class="h-author">${esc(last.author)}</div>` : ''}
            ${last.stop ? `<div class="h-where">توقفت عند</div><blockquote>${esc(last.stop)}</blockquote>` : '<div style="height:22px"></div>'}
            <div class="ruler"><i style="width:${pct(last)}%"></i></div>
            <div class="h-meta"><button class="solid" data-hero="go"><svg class="i"><use href="#i-play"/></svg>تابع القراءة</button>
                <span>${where}</span><span>${last.chap ? esc(last.chap) : ''}</span><span>${last.time > 60000 ? `وقت القراءة ${fmtMin(last.time)}` : ''}</span></div>
        </div>`
    hero.onclick = e => e.target.closest('[data-more]') ? null : openBook(last)
    fillCovers(hero)
}

const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
// home: a real shelf of the books read most recently, right under "continue reading"
function renderRecent() {
    const heroId = $('#hero').classList.contains('hidden') ? null : lastRead()?.id
    const list = books.filter(b => b.opened && !b.missing && b.id !== heroId).sort((a, b) => b.opened - a.opened).slice(0, 24)
    const box = $('#recent')
    if (!list.length || lib.q) { box.classList.add('hidden'); return }
    box.classList.remove('hidden')
    box.innerHTML = `<section class="shelfrow"><div class="shelf-head"><h3>آخر ما قرأت</h3><small>${booksWord(list.length)}</small></div>
        <div class="shelf-books">${list.map(b => `<div class="spine" data-id="${b.id}" title="${esc(b.title)}">${coverHTML(b)}<i class="sp-bar"><b style="width:${pct(b)}%"></b></i></div>`).join('')}</div>
        <div class="plank"></div></section>`
    fillCovers(box)
}
$('#recent').addEventListener('click', e => { const s = e.target.closest('.spine'); if (s) openBook(books.find(b => b.id === s.dataset.id)) })

let worldOpen = null   // a shelf opened in full inside "my world"
function renderShelf() {
    const pinned = books.filter(b => b.pinned && !b.missing).sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0))
    const rows = [...(pinned.length ? [{ id: 'pinned', name: 'المثبتة', list: pinned }] : []),
        ...shelves.map(sh => ({ id: sh.id, name: sh.name, custom: true, list: books.filter(b => b.shelves?.includes(sh.id) && !b.missing).sort((a, b) => (b.opened || 0) - (a.opened || 0)) }))]
    const box = $('#bookcase')
    const open = rows.find(r => r.id === worldOpen)
    if (worldOpen && !open) worldOpen = null
    if (open) {
        $('#world-sub').textContent = `رف «${open.name}»، ${open.list.length ? booksWord(open.list.length) : 'فارغ'}`
        box.innerHTML = `<section class="shelfrow full"><div class="shelf-head"><button class="flat" data-bc="close"><svg class="i"><use href="#i-back"/></svg>كل الرفوف</button><h3>${esc(open.name)}</h3><small></small>
              ${open.custom ? `<button class="flat" data-bc="menu" data-id="${open.id}" aria-label="خيارات الرف"><svg class="i"><use href="#i-more"/></svg></button>` : ''}</div>
            ${open.list.length ? chunk(open.list, Math.max(2, Math.floor(((box.clientWidth || innerWidth) - 16) / 140))).map(c => `<div class="shelf-books">${c.map(b => `<div class="spine" data-id="${b.id}" title="${esc(b.title)}">${coverHTML(b)}</div>`).join('')}</div><div class="plank"></div>`).join('')
                : '<div class="shelf-hint">ضع كتابا هنا من زر النقاط الثلاث تحت أي كتاب ثم "الرفوف".</div><div class="plank"></div>'}</section>`
        fillCovers(box); return
    }
    const onShelves = new Set(rows.flatMap(r => r.list.map(b => b.id))).size
    $('#world-sub').textContent = rows.length ? `${countAr(rows.length, 'رف واحد', 'رفان', 'رفوف', 'رفا')}، ${booksWord(onShelves)}` : ''
    box.innerHTML = (rows.length ? '' : `<div class="bc-empty">أنشئ رفوفا بأسماء تختارها، مثل "التفسير" أو "أقرؤه هذا الشهر"، ثم ضع عليها الكتب من قائمة أي كتاب.</div>`)
        + rows.map(r => `<section class="shelfrow" data-shelf="${r.id}">
            <div class="shelf-head"><h3>${esc(r.name)}</h3><small>${r.list.length ? booksWord(r.list.length) : 'فارغ'}</small>
              ${r.list.length ? `<button class="flat" data-bc="all" data-id="${r.id}">عرض الكل</button>` : ''}
              ${r.custom ? `<button class="flat" data-bc="menu" data-id="${r.id}" aria-label="خيارات الرف"><svg class="i"><use href="#i-more"/></svg></button>` : ''}</div>
            <div class="shelf-books">${r.list.length ? r.list.slice(0, 30).map(b => `<div class="spine" data-id="${b.id}" title="${esc(b.title)}">${coverHTML(b)}</div>`).join('')
                : '<div class="shelf-hint">ضع كتابا هنا من زر النقاط الثلاث تحت أي كتاب ثم "الرفوف".</div>'}</div>
            <div class="plank"></div></section>`).join('')
    fillCovers(box)
}
$('#btn-world').onclick = () => { worldOpen = null; renderShelf(); goHome('world') }
$('#btn-world-back').onclick = () => goHome('library')
$('#btn-world-new').onclick = () => shelfDialog(null, () => renderLib())
$('#bookcase').addEventListener('click', e => {
    const s = e.target.closest('.spine')
    if (s) return openBook(books.find(b => b.id === s.dataset.id))
    const a = e.target.closest('[data-bc]'); if (!a) return
    const id = a.dataset.id, sh = shelves.find(x => x.id === id)
    if (a.dataset.bc === 'new') shelfDialog(null, () => renderLib())
    if (a.dataset.bc === 'all') { worldOpen = id; renderShelf(); $('#world').scrollTop = 0 }
    if (a.dataset.bc === 'close') { worldOpen = null; renderShelf() }
    if (a.dataset.bc === 'menu' && sh) shelfMenu(sh)
})
function shelfMenu(sh) {
    const i = shelves.indexOf(sh)
    modal(`<h3>رف «${esc(sh.name)}»</h3>
        <button class="act" data-a="rename"><svg class="i"><use href="#i-aa"/></svg>إعادة التسمية</button>
        ${i > 0 ? '<button class="act" data-a="up"><svg class="i"><use href="#i-back"/></svg>نقل الرف للأعلى</button>' : ''}
        ${i < shelves.length - 1 ? '<button class="act" data-a="down"><svg class="i" style="transform:rotate(180deg)"><use href="#i-back"/></svg>نقل الرف للأسفل</button>' : ''}
        <button class="act" data-a="del"><svg class="i"><use href="#i-close"/></svg>حذف الرف<small>الكتب تبقى في المكتبة</small></button>
        <div class="acts"><button class="solid" data-a="x">إغلاق</button></div>`, box => {
        box.onclick = e => {
            const a = e.target.closest('[data-a]')?.dataset.a
            if (a === 'x') closeModal()
            if (a === 'rename') shelfDialog(sh, () => renderLib())
            if (a === 'up' || a === 'down') { const j = a === 'up' ? i - 1 : i + 1; [shelves[i], shelves[j]] = [shelves[j], shelves[i]]; saveShelves(); closeModal(); renderLib() }
            if (a === 'del') confirmBox(`حذف رف «${esc(sh.name)}»؟`, 'الكتب نفسها تبقى في المكتبة.', 'حذف الرف', () => {
                shelves = shelves.filter(x => x !== sh); saveShelves()
                for (const b of books) b.shelves = (b.shelves || []).filter(x => x !== sh.id)
                saveBooks(); if (lib.tab === sh.id) lib.tab = 'all'; renderLib()
            })
        }
    })
}

function renderTabs() {
    const live = books.filter(b => !b.missing || lib.tab === 'all')
    const all = TABS.map(([id, name, f]) => [id, name, live.filter(f).length])
    if (!all.some(t => t[0] === lib.tab)) lib.tab = 'all'
    $('#tabs').innerHTML = all.filter(([id, , n]) => n || id === 'all' || id === lib.tab)
        .map(([id, name, n]) => `<button data-tab="${id}" class="${lib.tab === id ? 'on' : ''}">${esc(name)}<sup>${n}</sup></button>`).join('')
}

// the folder a book came from, for "sort by folder"
function folderOf(b) {
    if (!b.path) return { key: '~manual', name: b.uri.startsWith('file:') ? 'ملفات مفتوحة من تطبيقات أخرى' : 'كتب أضفتها بنفسك', sub: '' }
    const dir = b.path.replace(/\/[^/]*$/, '')
    const rel = dir.replace(/^\/storage\/emulated\/\d+/, '').replace(/^\/storage\/[^/]+/, m => m === '/storage/emulated' ? '' : '')
    const parts = rel.split('/').filter(Boolean)
    return { key: dir, name: parts.at(-1) || 'الذاكرة الرئيسية', sub: parts.length > 1 ? parts.join(' / ') : '' }
}

function renderLib() {
    renderToday(); renderTabs()
    const q = norm(lib.q.trim())
    const f = tabFilter(lib.tab)
    const list = books.filter(b => f(b) && (!q || norm(`${b.title} ${b.author} ${b.name}`).includes(q)))
    const by = {
        recent: (a, b) => (b.opened || 0) - (a.opened || 0) || b.added - a.added,
        added: (a, b) => b.added - a.added,
        title: (a, b) => a.title.localeCompare(b.title, 'ar'),
        author: (a, b) => (a.author || 'ي').localeCompare(b.author || 'ي', 'ar') || a.title.localeCompare(b.title, 'ar'),
        progress: (a, b) => (b.frac || 0) - (a.frac || 0),
        size: (a, b) => b.size - a.size,
        folder: (a, b) => a.title.localeCompare(b.title, 'ar'),
    }[$('#lib-sort').value]
    list.sort(by)
    renderHero(); renderRecent(); renderShelf()
    const grid = $('#grid')
    if ($('#lib-sort').value === 'folder' && list.length) {
        const groups = new Map()
        for (const b of list) { const f = folderOf(b); if (!groups.has(f.key)) groups.set(f.key, { ...f, books: [] }); groups.get(f.key).books.push(b) }
        const sorted = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'))
        grid.className = 'groups'
        grid.innerHTML = sorted.map(g => `<section class="fgroup"><h3 class="sec-title">${esc(g.name)} <small>${booksWord(g.books.length)}</small></h3>
            ${g.sub ? `<div class="fpath">${esc(g.sub)}</div>` : ''}<div class="cards ${lib.view}">${g.books.map(cardHTML).join('')}</div></section>`).join('')
    } else {
        grid.className = 'cards ' + lib.view
        grid.innerHTML = list.map(cardHTML).join('')
    }
    fillCovers(grid)
    $('#btn-view').innerHTML = `<svg class="i"><use href="#i-${lib.view === 'grid' ? 'list' : 'grid'}"/></svg>`
    const empty = $('#lib-empty')
    empty.classList.toggle('hidden', list.length > 0)
    if (!books.length) empty.innerHTML = `<h2>مكتبتك تنتظر كتبها</h2>
        امسح الجهاز ليجد القارئ كل كتب PDF وEPUB وMOBI وAZW3 وFB2 وCBZ وTXT، أو أضف كتبا بعينها.
        <div class="acts"><button class="solid" data-empty="scan"><svg class="i"><use href="#i-scan"/></svg>مسح الجهاز</button><button data-empty="add"><svg class="i"><use href="#i-plus"/></svg>إضافة كتب</button></div>`
    else empty.innerHTML = q ? `<h2>لا نتائج</h2>لا يوجد كتاب يطابق «${esc(lib.q)}».` : `<h2>لا كتب هنا بعد</h2>${shelves.some(s => s.id === lib.tab) ? 'أضف كتبا إلى هذا الرف من قائمة الكتاب: زر النقاط الثلاث ثم "إضافة إلى رف".' : 'اختر تبويبا آخر.'}`
}

$('#lib-empty').addEventListener('click', e => {
    const a = e.target.closest('[data-empty]')?.dataset.empty
    if (a === 'scan') startScan(true)
    if (a === 'add') addFilesClick()
})
$('#grid').addEventListener('click', e => {
    const more = e.target.closest('[data-more]')
    if (more) { e.stopPropagation(); return bookMenu(books.find(b => b.id === more.dataset.more)) }
    const card = e.target.closest('.book')
    if (card) openBook(books.find(b => b.id === card.dataset.id))
})
// long press on a card opens its menu
let lpT
for (const page of ['#library', '#world']) $(page).addEventListener('pointerdown', e => {
    const card = e.target.closest('.book, .spine'); if (!card) return
    lpT = setTimeout(() => { lpT = 'fired'; bookMenu(books.find(b => b.id === card.dataset.id)) }, 600)
})
for (const page of ['#library', '#world']) for (const ev of ['pointerup', 'pointercancel', 'pointermove']) $(page).addEventListener(ev, e => { if (ev !== 'pointermove' || Math.abs(e.movementY) > 4) { if (lpT !== 'fired') clearTimeout(lpT) } })
for (const page of ['#library', '#world']) {
    $(page).addEventListener('click', e => { if (lpT === 'fired') { e.stopPropagation(); e.preventDefault(); lpT = null } }, true)
    $(page).addEventListener('contextmenu', e => e.preventDefault())
}

$('#tabs').addEventListener('click', e => {
    const t = e.target.closest('[data-tab]')?.dataset.tab
    if (!t) return
    if (t === '+') return shelfDialog()
    lib.tab = t; renderLib()
})
$('#shelf-manage').addEventListener('click', e => {
    const a = e.target.closest('[data-sm]')?.dataset.sm
    const sh = shelves.find(s => s.id === lib.tab)
    if (!sh) return
    if (a === 'rename') shelfDialog(sh)
    if (a === 'del') confirmBox(`حذف رف «${esc(sh.name)}»؟`, 'الكتب نفسها تبقى في المكتبة.', 'حذف الرف', () => {
        shelves = shelves.filter(s => s !== sh); saveShelves()
        for (const b of books) b.shelves = (b.shelves || []).filter(x => x !== sh.id)
        saveBooks(); lib.tab = 'all'; renderLib()
    })
})
function shelfDialog(sh, then) {
    modal(`<h3>${sh ? 'إعادة تسمية الرف' : 'رف جديد'}</h3><input id="shelf-name" style="width:100%" maxlength="40" placeholder="مثال: كتب التفسير" value="${esc(sh?.name || '')}">
        <div class="acts"><button class="solid" data-a="ok">${sh ? 'حفظ' : 'إنشاء الرف'}</button><button class="flat" data-a="x">إلغاء</button></div>`, box => {
        const inp = box.querySelector('#shelf-name'); inp.focus()
        const ok = () => {
            const name = inp.value.trim(); if (!name) return inp.focus()
            if (sh) sh.name = name
            else { sh = { id: 's' + Date.now().toString(36), name }; shelves.push(sh) }
            saveShelves(); closeModal()
            if (then) then(sh); else { lib.tab = sh.id; renderLib() }
        }
        inp.onkeydown = e => { if (e.key === 'Enter') ok() }
        box.onclick = e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'ok') ok(); if (a === 'x') closeModal() }
    })
}
function confirmBox(title, text, okLabel, onOk) {
    modal(`<h3>${title}</h3><p>${text}</p><div class="acts"><button class="solid" data-a="ok">${okLabel}</button><button class="flat" data-a="x">إلغاء</button></div>`, box => {
        box.onclick = e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'ok') { closeModal(); onOk() } if (a === 'x') closeModal() }
    })
}

$('#btn-find').onclick = () => { $('#lib-find').classList.toggle('hidden'); if (!$('#lib-find').classList.contains('hidden')) $('#lib-search').focus() }
$('#btn-find-x').onclick = () => { lib.q = ''; $('#lib-search').value = ''; $('#lib-find').classList.add('hidden'); renderLib() }
$('#lib-search').addEventListener('input', e => { lib.q = e.target.value; renderLib() })
$('#lib-sort').value = LS.get('sort', 'recent')
$('#lib-sort').addEventListener('change', () => { LS.set('sort', $('#lib-sort').value); renderLib() })
$('#btn-view').onclick = () => { lib.view = lib.view === 'grid' ? 'list' : 'grid'; LS.set('view', lib.view); renderLib() }

function bookMenu(b) {
    if (!b) return
    const fxl = b.fmt === 'PDF' || b.fmt === 'CBZ'
    const row = (a, icon, label, hint = '') => `<button class="act" data-a="${a}"><svg class="i"><use href="#i-${icon}"/></svg>${label}${hint ? `<small>${hint}</small>` : ''}</button>`
    const shelfNames = shelves.filter(s => b.shelves?.includes(s.id)).map(s => s.name).join('، ')
    modal(`<div class="bm-head"><div>${coverHTML(b)}</div><div style="min-width:0"><h3 style="margin:0">${esc(b.title)}</h3>
            <div class="mut">${esc(b.author || '')}</div><div class="mut" style="font-size:14px;margin-top:4px">${b.opened ? `${pct(b)}% مقروء` : 'لم تبدأه بعد'}</div></div></div>
        ${b.missing ? '' : row('open', 'play', b.opened ? 'تابع القراءة' : 'ابدأ القراءة', b.page ? `صفحة ${b.page}` : '')}
        ${b.opened && !b.missing ? row('restart', 'restart', 'ابدأ من البداية') : ''}
        ${row('pin', 'pin', b.pinned ? 'إزالة من الرف' : 'تثبيت على الرف')}
        ${row('shelf', 'shelf', 'الرفوف', shelfNames || 'ضعه على رف')}
        ${row('done', 'check', isDone(b) ? 'تعليم كغير مقروء' : 'تعليم كمقروء')}
        ${b.notes.length || b.marks.length ? row('export', 'export', 'تصدير التظليل والعلامات', `${b.notes.length + b.marks.length}`) : ''}
        ${fxl ? row('dir', 'swap', 'اتجاه الصفحات', b.dir === 'ltr' ? 'من اليسار' : b.dir === 'rtl' ? 'من اليمين' : 'تلقائي') : ''}
        ${row('hide', 'hide', 'إزالة من المكتبة', 'الملف يبقى في الجهاز')}
        <dl class="info"><dt>الصيغة</dt><dd>${b.fmt}، ${fmtSize(b.size)}</dd><dt>الملف</dt><dd><bdi dir="ltr">${esc(b.path || b.name)}</bdi></dd>
        <dt>أضيف</dt><dd>${fmtDate(b.added)}</dd><dt>آخر قراءة</dt><dd>${fmtDate(b.opened)}</dd>
        ${b.time > 60000 ? `<dt>وقت القراءة</dt><dd>${fmtMin(b.time)}</dd>` : ''}${b.err ? `<dt>آخر خطأ</dt><dd>${esc(b.err)}</dd>` : ''}</dl>`, box => {
        fillCovers(box)
        box.onclick = e => {
            const a = e.target.closest('[data-a]')?.dataset.a
            if (!a) return
            if (a === 'open') { closeModal(); openBook(b) }
            if (a === 'restart') { b.loc = null; b.frac = 0; b.finished = false; saveBooks(); closeModal(); openBook(b) }
            if (a === 'pin') { b.pinned = !b.pinned; b.pinnedAt = Date.now(); saveBooks(); closeModal(); renderLib(); toast(b.pinned ? 'ثُبّت على الرف' : 'أزيل من الرف') }
            if (a === 'shelf') shelfPicker(b)
            if (a === 'done') { const d = isDone(b); b.finished = !d; if (d && b.frac >= .985) b.frac = .98; saveBooks(); closeModal(); renderLib() }
            if (a === 'export') exportNotes(b)
            if (a === 'dir') { b.dir = !b.dir ? 'rtl' : b.dir === 'rtl' ? 'ltr' : undefined; saveBooks(); bookMenu(b) }
            if (a === 'hide') confirmBox('إزالة الكتاب من المكتبة؟', 'لن يُحذف الملف من الجهاز، ولن يعيده المسح. يمكنك استعادته من الإعدادات.', 'إزالة', () => {
                books = books.filter(x => x.id !== b.id); hiddenIds.push(b.id); LS.set('hidden', hiddenIds)
                hiddenBooks.push({ id: b.id, uri: b.uri, name: b.name, size: b.size, path: b.path }); LS.set('hiddenBooks', hiddenBooks)
                saveBooks(); coverDel(b.id); renderLib(); toast('أزيل من المكتبة')
            })
        }
    })
}
let hiddenBooks = LS.get('hiddenBooks', [])

function shelfPicker(b) {
    const draw = () => modal(`<h3>على أي رف تضع «${esc(b.title)}»؟</h3><p class="mut" style="margin:0 0 6px;font-size:14px">يمكن أن يكون الكتاب على أكثر من رف.</p>
        ${shelves.map(s => `<div class="check ${b.shelves?.includes(s.id) ? 'on' : ''}" data-s="${s.id}"><i>${b.shelves?.includes(s.id) ? '✓' : ''}</i>${esc(s.name)}</div>`).join('') || '<p class="mut">لا رفوف بعد.</p>'}
        <div class="acts"><button data-a="new"><svg class="i"><use href="#i-plus"/></svg>رف جديد</button><button class="solid" data-a="x">تم</button></div>`, box => {
        box.onclick = e => {
            const s = e.target.closest('[data-s]')?.dataset.s
            if (s) { b.shelves = b.shelves || []; b.shelves = b.shelves.includes(s) ? b.shelves.filter(x => x !== s) : [...b.shelves, s]; saveBooks(); draw() }
            const a = e.target.closest('[data-a]')?.dataset.a
            if (a === 'new') shelfDialog(null, sh => { b.shelves = [...(b.shelves || []), sh.id]; saveBooks(); draw() })
            if (a === 'x') { closeModal(); renderLib() }
        }
    })
    draw()
}

function exportNotes(b) {
    const lines = [`${b.title}${b.author ? ' - ' + b.author : ''}`, '']
    if (b.notes.length) { lines.push('التظليل والملاحظات', ''); for (const n of b.notes) lines.push(`«${n.text}»`, ...(n.note ? [`ملاحظة: ${n.note}`] : []), n.label ? `(${n.label})` : '', '') }
    if (b.marks.length) { lines.push('العلامات', ''); for (const m of b.marks) lines.push(`- ${m.label || ''} ${m.text || ''}`.trim()) }
    saveTextFile(`${b.title} - ملاحظات.txt`, 'text/plain', lines.join('\n'))
}
function saveTextFile(name, mime, text) {
    if (A?.saveText) return A.saveText(name.replace(/[\\/:*?"<>|]/g, '_'), mime, text)
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name; a.click()
}

// scanning
let scanning = false
function startScan(userAsked) {
    if (!A) { if (userAsked) addFilesClick(); return }
    if (!A.hasAllFiles()) {
        if (!userAsked) return
        return confirmBox('السماح بالوصول إلى الملفات', 'ليجد القارئ كل الكتب في الجهاز يحتاج صلاحية "الوصول إلى كل الملفات". سيفتح أندرويد صفحة الإعدادات: فعّل الصلاحية ثم ارجع للتطبيق وسيبدأ المسح وحده. القارئ لا يرسل أي ملف خارج الجهاز.', 'فتح الإعدادات', () => { pendingScan = true; A.requestAllFiles() })
    }
    if (scanning) return
    scanning = true
    $('#scanbar').classList.remove('hidden'); $('#scan-text').textContent = 'جار مسح الجهاز'
    A.scanDevice()
}
let pendingScan = false
$('#btn-scan').onclick = () => startScan(true)

function addFilesClick() {
    if (A) A.pickFiles()
    else $('#file-input').click()
}
$('#btn-add').onclick = addFilesClick
$('#file-input').addEventListener('change', e => {
    const list = Array.from(e.target.files).map(f => {
        const uri = 'mem:' + f.name + ':' + f.size
        memFiles.set(hid(uri), f)
        return { uri, name: f.name, size: f.size }
    })
    addFiles(list)
    e.target.value = ''
})
// plain colourful day mode: real colours, white page, no e-paper effects; one tap restores the ink look
const LOOK = ['theme', 'day', 'night', 'gray', 'eink', 'grain', 'warm', 'warmN', 'dim', 'front', 'flash', 'turnFx', 'autoNight']
function toggleColor() {
    if (S.theme === 'color') { Object.assign(S, S.lookSaved || { theme: 'paper' }); S.lookSaved = null; if (S.theme === 'color') S.theme = 'paper' }
    else {
        S.lookSaved = Object.fromEntries(LOOK.map(k => [k, S[k]]))
        Object.assign(S, { theme: 'color', gray: false, eink: false, grain: 0, warm: 0, warmN: 0, dim: 0, front: false, flash: 0, turnFx: 'none', autoNight: false })
    }
    saveSettings(); applyTheme(); applyRenderer(); renderLib()
    if (!$('#sh-aa').classList.contains('hidden')) renderAa()
    toast(S.theme === 'color' ? 'الوضع النهاري الملون' : 'عاد نمط الحبر: ' + THEMES[S.theme].name)
}
$('#btn-color').onclick = toggleColor
function toggleDayNight() {
    if (S.theme === 'color') { toggleColor(); if (!isDay(S.theme)) return }
    if (isDay(S.theme)) { S.day = S.theme; S.theme = S.night } else { S.night = S.theme; S.theme = S.day }
    saveSettings(); applyTheme(); applyRenderer()
    if (!$('#sh-aa').classList.contains('hidden')) renderAa()
    toast(THEMES[S.theme].name)
}
$('#btn-theme-lib').onclick = toggleDayNight

// app settings
const switchRow = (key, label, help) => `<div class="switch ${S[key] ? 'on' : ''}" data-sw="${key}"><div class="grow">${label}${help ? `<small>${help}</small>` : ''}</div><i></i></div>`
function appSettings() {
    const missing = books.filter(b => b.missing).length
    modal(`<h3>الإعدادات</h3>
        <div class="group-title">المكتبة</div>
        ${A ? switchRow('autoScan', 'مسح الجهاز عند كل تشغيل', 'يجد الكتب الجديدة وحده ويعلّم المحذوفة "مفقود".') : ''}
        ${switchRow('openLast', 'فتح آخر كتاب عند تشغيل التطبيق', 'يبدأ مباشرة من الصفحة التي توقفت عندها.')}
        ${switchRow('autoNight', 'الوضع الليلي التلقائي', `من ${S.nightFrom}:00 إلى ${S.nightTo}:00. الساعات والدفء والتعتيم من زر الإضاءة داخل الكتاب.`)}
        <button class="act" data-a="scan"><svg class="i"><use href="#i-scan"/></svg>مسح الجهاز الآن</button>
        ${A ? '<button class="act" data-a="folder"><svg class="i"><use href="#i-plus"/></svg>إضافة مجلد بعينه<small>من بطاقة ذاكرة أو تخزين سحابي</small></button>' : ''}
        ${missing ? `<button class="act" data-a="missing"><svg class="i"><use href="#i-close"/></svg>إزالة الكتب المفقودة<small>${missing}</small></button>` : ''}
        ${hiddenBooks.length ? `<button class="act" data-a="unhide"><svg class="i"><use href="#i-restart"/></svg>استعادة الكتب المزالة<small>${hiddenBooks.length}</small></button>` : ''}
        <div class="group-title">النسخة الاحتياطية</div>
        <button class="act" data-a="backup"><svg class="i"><use href="#i-export"/></svg>حفظ نسخة احتياطية<small>المواضع والعلامات والتظليل والرفوف</small></button>
        <button class="act" data-a="restore"><svg class="i"><use href="#i-restart"/></svg>استعادة من نسخة احتياطية</button>
        <div class="group-title">حول التطبيق</div>
        <p style="margin:6px 0">قارئ الحبر ${VERSION}. قارئ كتب بأسلوب شاشات الحبر الإلكتروني، يعمل دون إنترنت.<br><b>تطوير أبو عبدالله الشامي</b></p>
        <p class="mut" style="font-size:13.5px;margin:0">مكونات مفتوحة المصدر: foliate-js (MIT)، PDF.js (Apache 2.0)، zip.js (BSD-3)، fflate (MIT)، خطا أميري ونوتو نسخ (OFL).</p>
        <div class="acts"><button data-a="wa">تواصل مع المطور</button><button class="solid" data-a="x">إغلاق</button></div>`, box => {
        box.onclick = e => {
            const sw = e.target.closest('[data-sw]')?.dataset.sw
            if (sw) { S[sw] = !S[sw]; saveSettings(); appSettings(); if (sw === 'autoScan' && S.autoScan) startScan(true); if (sw === 'autoNight') { autoWas = null; autoNightTick() } return }
            const a = e.target.closest('[data-a]')?.dataset.a
            if (a === 'x') closeModal()
            if (a === 'wa') openUrl('https://wa.me/963968744241')
            if (a === 'scan') { closeModal(); startScan(true) }
            if (a === 'folder') { closeModal(); A.pickFolder() }
            if (a === 'missing') { const gone = books.filter(b => b.missing); books = books.filter(b => !b.missing); gone.forEach(b => coverDel(b.id)); saveBooks(); renderLib(); appSettings(); toast(`أزيل ${booksWord(gone.length)}`) }
            if (a === 'unhide') { hiddenIds = []; LS.set('hidden', []); const back = hiddenBooks; hiddenBooks = []; LS.set('hiddenBooks', []); closeModal(); addFiles(back) }
            if (a === 'backup') saveTextFile(`قارئ الحبر - نسخة ${today()}.json`, 'application/json', JSON.stringify({ app: 'InkReader', v: 1, books, shelves, settings: S, hidden: hiddenIds, hiddenBooks }))
            if (a === 'restore') { if (A) A.pickText(); else toast('الاستعادة متاحة في تطبيق أندرويد') }
        }
    })
}
$('#btn-settings').onclick = appSettings

function restoreBackup(text) {
    try {
        const d = JSON.parse(text)
        if (d.app !== 'InkReader' || !Array.isArray(d.books)) throw 0
        const byId = new Map(books.map(b => [b.id, b]))
        let n = 0
        for (const rb of d.books) {
            const b = byId.get(rb.id) || books.find(x => x.name === rb.name && x.size === rb.size)
            if (b) {
                // merge: the newer reading position wins, nothing already on the device is lost
                if ((rb.opened || 0) > (b.opened || 0)) Object.assign(b, { frac: rb.frac, loc: rb.loc, page: rb.page, total: rb.total, opened: rb.opened, finished: rb.finished, stop: rb.stop, chap: rb.chap })
                const union = (x = [], y = [], key) => [...x, ...y.filter(i => !x.some(j => j[key] === i[key]))]
                b.marks = union(b.marks, rb.marks, 'cfi'); b.notes = union(b.notes, rb.notes, 'cfi')
                b.shelves = [...new Set([...(b.shelves || []), ...(rb.shelves || [])])]
                b.pinned = b.pinned || rb.pinned; b.pinnedAt = b.pinnedAt || rb.pinnedAt
                b.time = Math.max(b.time || 0, rb.time || 0); b.dir = b.dir || rb.dir; b.z = b.z || rb.z
                n++
            }
            else { books.push({ ...rb, meta: 0 }); n++ }
        }
        for (const s of d.shelves || []) if (!shelves.some(x => x.id === s.id)) shelves.push(s)
        saveBooks(); saveShelves(); closeModal(); renderLib(); metaQueue()
        toast(`استُعيدت بيانات ${booksWord(n)}`)
    } catch { toast('الملف ليس نسخة احتياطية من قارئ الحبر', 3500) }
}

// ---------- reader ----------
let view = null, cur = null, isFXL = false, rtl = false, lastLoc = null
let turns = 0, swipeAt = 0, tapGuard = 0, selCtx = null, clockT = null, sliding = false, lastTurn = 0

// if opening hangs, say where it stopped instead of leaving the spinner forever
let openSeq = 0, stage = '', cur0 = null
const chromeVer = () => +((navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || 0)
function watchOpen(seq, b) {
    setTimeout(() => {
        if (seq !== openSeq || $('#busy').classList.contains('hidden')) return
        busy(false); closeView()
        $('#reader').classList.add('hidden'); showHome()
        const v = chromeVer()
        const err = [...(window.__errors?.slice(-3) || []), ...(window.__frameLog || []), A?.navLog?.() || ''].filter(Boolean).join(' | ').slice(0, 400)
        b.err = `توقف عند: ${stage}${err ? '، ' + err : ''}`.slice(0, 300); saveBooks()
        modal(`<h3>لم يكتمل فتح الكتاب</h3><p>توقف الفتح عند مرحلة: <b>${esc(stage)}</b>.</p>
            ${err ? `<p class="mut" style="font-size:14px"><bdi dir="ltr">${esc(err)}</bdi></p>` : ''}
            <p class="mut" style="font-size:14px">إصدار التطبيق ${VERSION}، إصدار WebView في الجهاز: ${v || 'غير معروف'}${v && v < 110 ? '. هذا الإصدار قديم: حدّث Android System WebView أو Chrome من المتجر ثم جرّب مرة أخرى.' : ''}</p>
            <div class="acts"><button class="solid" data-a="x">حسنا</button><button data-a="wa">أرسل الخطأ للمطور</button></div>`, box => {
            box.onclick = e => {
                const a = e.target.closest('[data-a]')?.dataset.a
                if (a === 'x') closeModal()
                if (a === 'wa') openUrl('https://wa.me/963968744241?text=' + encodeURIComponent(`قارئ الحبر ${VERSION}، WebView ${v}، ${b.fmt}: ${b.err}`))
            }
        })
    }, 30000)
}

async function openBook(b) {
    if (!b) return
    const seq = ++openSeq
    window.__errors.length = 0; window.__frameLog.length = 0; A?.navLog?.()
    busy(true, 'جار فتح الكتاب', b.title)
    watchOpen(seq, b)
    clearInterval(clockT)
    let book
    try {
        stage = 'قراءة الملف من الجهاز'
        cur0 = b
        book = await bookFromRecord(b)
    } catch (e) {
        busy(false); openSeq++
        b.err = String(e?.message || e).slice(0, 200); saveBooks()
        modal(`<h3>تعذر فتح الكتاب</h3><p>${esc(b.err)}</p><div class="acts"><button onclick="document.getElementById('modal').classList.add('hidden')">حسنا</button></div>`)
        return
    }
    // book scripts never run: inject a CSP into every (X)HTML section; missing resources don't break loading
    book.transformTarget?.addEventListener('data', ({ detail }) => {
        const csp = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'"/>`
        detail.data = Promise.resolve(detail.data).then(d => typeof d === 'string' && /html/.test(detail.type)
            ? (/<head[^>]*>/i.test(d) ? d.replace(/<head([^>]*)>/i, `<head$1>${csp}`) : d) : d).catch(() => '')
    })
    closeView()
    cur = b
    isFXL = book.rendition?.layout === 'pre-paginated'
    rtl = false
    if (isFXL) {
        const guess = isAr(langStr(book.metadata?.title)) || isAr(b.name) || /^ar/.test(langStr(book.metadata?.language)) ? 'rtl' : 'ltr'
        book.dir = b.dir || guess
        rtl = book.dir === 'rtl'
        if (S.spread === 'single') book.rendition = { ...(book.rendition || {}), spread: 'none' }
    }
    // the reader is shown (under the busy cover) before layout, so the page has a real size to paginate into
    hideHome(); $('#reader').classList.remove('hidden')
    appliedScale = 0; scrollBound = false; edge = 'top'
    view = document.createElement('foliate-view')
    $('#view-wrap').append(view)
    try {
        stage = 'تجهيز محرك العرض'
        await view.open(book)
        bindView()
        applyRenderer()
        stage = 'عرض الصفحة'
        await view.init({ lastLocation: b.loc || null, showTextStart: !b.loc })
    } catch (e) {
        closeView(); busy(false); openSeq++
        $('#reader').classList.add('hidden'); showHome()
        modal(`<h3>تعذر عرض الكتاب</h3><p>${esc(e?.message || e)}</p><div class="acts"><button onclick="document.getElementById('modal').classList.add('hidden')">حسنا</button></div>`)
        return
    }
    if (seq !== openSeq) return
    stage = 'تم'
    b.opened = Date.now(); b.err = undefined; saveBooks()
    hideHome(); $('#reader').classList.remove('hidden')
    $('#r-title').textContent = b.title
    hideChrome()
    busy(false)
    A?.setReading(true, S.vol)
    if (S.light != null) A?.setBrightness(S.light / 100)
    A?.lockRotation(!!S.rotLock); $('#r-rot').classList.toggle('lock-on', !!S.rotLock)
    lastTurn = Date.now()
    applyAutoLight()
    tickClock(); clockT = setInterval(tickClock, 30000)
    $('#selbar [data-act="hl"]').classList.toggle('hidden', isFXL)
    $('#selbar [data-act="note"]').classList.toggle('hidden', isFXL)
}

function closeView() {
    if (!view) return
    try { view.close(); view.book?.destroy?.() } catch {}
    view.remove(); view = null; lastLoc = null; selCtx = null; wrapFilter(); setTr('off', true)
}
function closeReader() {
    saveBooks()
    closeView(); closeSheets(); hideChrome(); hideSel()
    clearInterval(clockT)
    A?.setReading(false, false); A?.setAutoLight?.(false); A?.setBrightness(-1); A?.lockRotation(false); luxDim = 0; applyTheme()
    $('#reader').classList.add('hidden'); showHome()
    cur = null
    renderLib(); metaQueue()
}

function bindView() {
    view.addEventListener('load', onDocLoad)
    view.addEventListener('relocate', onRelocate)
    view.addEventListener('external-link', e => { e.preventDefault(); openUrl(e.detail.href_) })
    view.addEventListener('create-overlay', e => {
        for (const n of cur.notes) if (n.index === e.detail.index) view.addAnnotation({ value: n.cfi })
    })
    view.addEventListener('draw-annotation', e => e.detail.draw(Overlayer.highlight, { color: THEMES[S.theme].hl }))
    view.addEventListener('show-annotation', e => { tapGuard = Date.now(); showNote(e.detail.value) })
    // own touch handling: block the paginator's finger-follow scrolling (e-ink pages jump, they don't slide)
    for (const t of ['touchstart', 'touchmove', 'touchend'])
        view.addEventListener(t, e => { if (!isFXL) e.stopPropagation(); touch(e, null) }, { capture: true, passive: false })
    view.addEventListener('click', e => tapAt(e.clientX, e.clientY))
}

const hasSel = doc => { const s = doc?.getSelection?.(); return !!s && !s.isCollapsed }
let tx = 0, ty = 0, tt = 0, pinch = null
const dist = ts => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY)
function touch(e, doc) {
    const t = e.changedTouches?.[0]
    if (!t) return
    // two fingers on a PDF or comic page: pinch to zoom (previewed live, rendered sharp on release)
    if (isFXL && e.touches?.length === 2) {
        if (!pinch) pinch = { d0: dist(e.touches), z0: curScale() }
        const r = Math.min(4, Math.max(.5, dist(e.touches) / pinch.d0))
        view.renderer.style.transform = `scale(${r})`; pinch.r = r
        if (e.cancelable) e.preventDefault()
        return
    }
    if (pinch && (e.type === 'touchend' || e.type === 'touchcancel')) {
        const z = pinch.z0 * (pinch.r || 1)
        view.renderer.style.transform = ''
        pinch = null; swipeAt = Date.now()
        setZoom({ mode: 'custom', zoom: z / fitScale() })
        return
    }
    if (e.type === 'touchstart') { tx = t.clientX; ty = t.clientY; tt = Date.now(); return }
    const dx = t.clientX - tx, dy = t.clientY - ty
    if (e.type === 'touchmove') {
        if (!isFXL && S.flow !== 'scrolled' && e.touches.length === 1 && Math.abs(dx) > Math.abs(dy) && !hasSel(doc) && e.cancelable) e.preventDefault()
        return
    }
    const pannable = isFXL && view.renderer.scrollWidth > view.renderer.clientWidth + 4 && !zoomCfg().lock
    if (!pannable && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - tt < 900 && !hasSel(doc)) {
        swipeAt = Date.now()
        turn(dx > 0 ? 'left' : 'right')
    }
}

function onDocLoad(e) {
    const { doc, index } = e.detail
    const win = doc.defaultView
    if (!isFXL) {
        if (!doc.documentElement.dir && /^(ar|fa|ur|he)/.test(langStr(view.book.metadata?.language))) doc.documentElement.dir = 'rtl'
        rtl = win.getComputedStyle(doc.body || doc.documentElement).direction === 'rtl'
    }
    for (const t of ['touchstart', 'touchmove', 'touchend'])
        win.addEventListener(t, ev => { if (!isFXL) ev.stopPropagation(); touch(ev, doc) }, { capture: true, passive: false })
    doc.addEventListener('click', ev => {
        if (ev.defaultPrevented || ev.target.closest?.('a[href]')) return
        if (!$('#selbar').classList.contains('hidden')) { doc.getSelection()?.removeAllRanges(); hideSel(); return }
        const fr = win.frameElement?.getBoundingClientRect()
        if (!fr) return
        const X = fr.left + ev.clientX * fr.width / win.innerWidth
        const Y = fr.top + ev.clientY * fr.height / win.innerHeight
        setTimeout(() => tapAt(X, Y), 0)
    })
    doc.addEventListener('keydown', onKey)
    let st
    doc.addEventListener('selectionchange', () => { clearTimeout(st); st = setTimeout(() => checkSel(doc, index), 300) })
}

function tapAt(X, Y) {
    if (!view || Date.now() - swipeAt < 450 || Date.now() - tapGuard < 450) return
    if (anyOpen()) { closeSheets(); hideChrome(); return }
    const w = innerWidth
    if (X < w * 0.3) turn('left')
    else if (X > w * 0.7) turn('right')
    else toggleChrome()
}
function turn(side) {
    if (!view) return
    hideChrome()
    const forward = (side === 'left') === rtl
    step(forward)
}
function step(forward) {
    if (isFXL && view) {
        const el = view.renderer, room = el.scrollHeight - el.clientHeight
        // a zoomed page is read top to bottom first; a cropped page always fits, so it just turns
        if (room > 8 && zoomCfg().mode !== 'crop') {
            if (forward && el.scrollTop < room - 8) { el.scrollTop = Math.min(room, el.scrollTop + el.clientHeight * .9); return }
            if (!forward && el.scrollTop > 8) { el.scrollTop = Math.max(0, el.scrollTop - el.clientHeight * .9); return }
        }
        edge = forward ? 'top' : 'bottom'
    }
    flashTick(); inkWipe(); globalThis.__pdfDir = forward === rtl ? -1 : 1
    return forward ? view.next() : view.prev()
}
// e-ink style page change: the old page is blanked, then the new one is drawn top to bottom in a few coarse steps
function inkWipe() {
    if (S.turnFx !== 'wipe' || (!isFXL && S.flow === 'scrolled')) return
    const w = $('#wipe'); w.classList.remove('run'); void w.offsetWidth; w.classList.add('run')
}
$('#wipe').addEventListener('animationend', () => $('#wipe').classList.remove('run'))
function flashTick() {
    if (!S.flash || ++turns % S.flash) return
    const f = $('#flash')
    f.style.background = THEMES[S.theme].fg; f.style.display = 'block'
    setTimeout(() => { f.style.background = THEMES[S.theme].bg; setTimeout(() => { f.style.display = 'none' }, 70) }, 90)
}
function onKey(e) {
    if (!view || e.target.tagName === 'INPUT') return
    if (e.key === 'ArrowLeft') turn('left')
    else if (e.key === 'ArrowRight') turn('right')
    else if (e.key === 'PageDown' || e.key === ' ') step(true)
    else if (e.key === 'PageUp') step(false)
}
document.addEventListener('keydown', onKey)

function onRelocate(e) {
    const d = e.detail
    lastLoc = d
    if (trMode !== 'off') trSoon()
    cur.frac = d.fraction ?? cur.frac
    cur.loc = d.cfi
    if (isFXL) { cur.page = (view.renderer.index ?? 0) + 1; cur.total = view.book.sections.length; fxlAfterTurn() }
    cur.opened = Date.now()
    const now = Date.now(), gap = now - lastTurn
    if (lastTurn && gap < 300000) { cur.time = (cur.time || 0) + gap; if (day.d !== today()) day = { d: today(), ms: 0 }; day.ms += gap }
    lastTurn = now
    const ex = isFXL ? '' : rangeText(d.range).replace(/\s+/g, ' ').trim()
    cur.stop = isFXL ? '' : ex.slice(0, 240)
    cur.chap = cur.fmt === 'CBZ' ? '' : d.tocItem?.label?.trim() || ''
    if ((cur.frac || 0) >= .985) cur.finished = true
    saveSoon()
    const pct = Math.round((cur.frac || 0) * 100)
    const chap = cur.fmt === 'CBZ' ? '' : d.tocItem?.label || ''
    let pos
    if (isFXL) pos = `صفحة ${cur.page} من ${cur.total}`
    else pos = d.location ? `موقع ${d.location.current + 1} من ${d.location.total}، ${pct}%` : `${pct}%`
    $('#st-chap').textContent = chap
    $('#st-pos').textContent = pos
    const left = !isFXL && d.time?.section ? Math.ceil(d.time.section) : 0
    $('#st-left').textContent = left ? `باقي الفصل ${left} د` : ''
    $('#bb-chap').textContent = chap
    $('#bb-pos').textContent = isFXL ? pos : `${pct}%`
    if (!sliding) $('#bb-slider').value = Math.round((cur.frac || 0) * 1000)
    $('#dogear').style.display = marksHere().length ? 'block' : 'none'
    $('#r-mark').classList.toggle('on', marksHere().length > 0)
}

// visible text of the page, with a space between blocks (range.toString() glues a heading to its paragraph)
function rangeText(r) {
    if (!r?.commonAncestorContainer) return ''
    const root = r.commonAncestorContainer
    if (root.nodeType === 3) return r.toString()
    const w = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const out = []
    let n, len = 0
    while ((n = w.nextNode()) && len < 400) {
        if (!r.intersectsNode(n)) continue
        let t = n.nodeValue
        if (n === r.endContainer) t = t.slice(0, r.endOffset)
        if (n === r.startContainer) t = t.slice(r.startOffset - (n === r.endContainer ? 0 : 0))
        out.push(t); len += t.length
    }
    return out.join(' ')
}

function tickClock() {
    const d = new Date()
    $('#st-clock').textContent = d.toLocaleTimeString('ar-SY-u-nu-latn', { hour: 'numeric', minute: '2-digit' })
    const bat = A?.battery?.()
    $('#st-bat').textContent = bat >= 0 ? `البطارية ${bat}%` : ''
}

// chrome & sheets
const sheets = ['#sh-nav', '#sh-search', '#sh-aa']
const anyOpen = () => sheets.some(s => !$(s).classList.contains('hidden')) || !$('#topbar').classList.contains('hidden')
function toggleChrome() { $('#topbar').classList.contains('hidden') ? showChrome() : hideChrome() }
function showChrome() { $('#topbar').classList.remove('hidden'); $('#bottombar').classList.remove('hidden') }
function hideChrome() { $('#topbar').classList.add('hidden'); $('#bottombar').classList.add('hidden') }
function openSheet(id) { closeSheets(); hideChrome(); $(id).classList.remove('hidden'); $('#dim-shade').classList.remove('hidden') }
function closeSheets() { for (const s of sheets) $(s).classList.add('hidden'); $('#dim-shade').classList.add('hidden') }
$('#dim-shade').onclick = closeSheets
for (const b of document.querySelectorAll('[data-close]')) b.onclick = closeSheets
$('#r-back').onclick = closeReader
$('#r-toc').onclick = () => { openSheet('#sh-nav'); navTab('toc') }
$('#r-search').onclick = () => { openSheet('#sh-search'); setTimeout(() => $('#q').focus(), 50) }
$('#r-aa').onclick = () => { openSheet('#sh-aa'); renderAa() }
$('#r-night').onclick = toggleDayNight
$('#r-mark').onclick = toggleMark
$('#r-light').onclick = () => { aaTab[isFXL ? 'fxl' : 'flow'] = 'light'; openSheet('#sh-aa'); renderAa() }
$('#r-rot').onclick = () => {
    S.rotLock = !S.rotLock; saveSettings(); A?.lockRotation(S.rotLock)
    $('#r-rot').classList.toggle('lock-on', S.rotLock); toast(S.rotLock ? 'قُفل دوران الشاشة على الاتجاه الحالي' : 'الدوران حر')
}
$('#r-goto').onclick = () => {
    hideChrome()
    const total = isFXL ? view.book.sections.length : 100
    modal(`<h3>${isFXL ? 'انتقال إلى صفحة' : 'انتقال إلى نسبة من الكتاب'}</h3>
        <div class="row"><input id="goto-n" type="number" inputmode="numeric" min="${isFXL ? 1 : 0}" max="${total}" class="grow" placeholder="${isFXL ? `من 1 إلى ${total}` : 'من 0 إلى 100'}"><span class="mut">${isFXL ? `من ${total}` : '%'}</span></div>
        <div class="acts"><button class="solid" data-a="go">انتقال</button><button class="flat" data-a="x">إلغاء</button></div>`, box => {
        const inp = box.querySelector('#goto-n'); inp.focus()
        const go = () => {
            const n = +inp.value
            if (!inp.value || isNaN(n) || n < (isFXL ? 1 : 0) || n > total) return toast(isFXL ? `اكتب رقما من 1 إلى ${total}` : 'اكتب نسبة من 0 إلى 100')
            closeModal(); flashTick()
            isFXL ? view.goTo(n - 1) : view.goToFraction(n / 100)
        }
        inp.onkeydown = e => { if (e.key === 'Enter') go() }
        box.onclick = e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'go') go(); if (a === 'x') closeModal() }
    })
}
$('#bb-hist').onclick = () => view?.history.back()
$('#bb-slider').addEventListener('input', () => { sliding = true })
$('#bb-slider').addEventListener('change', async e => { await view?.goToFraction(+e.target.value / 1000); sliding = false })

// bookmarks
function marksHere() {
    if (!lastLoc || !cur) return []
    if (isFXL) return cur.marks.filter(m => m.idx === view.renderer.index)
    const l = lastLoc.location
    if (!l) return []
    return cur.marks.filter(m => m.lc >= l.current && m.lc < Math.max(l.next, l.current + 1))
}
function toggleMark() {
    if (!lastLoc) return
    const here = marksHere()
    if (here.length) { cur.marks = cur.marks.filter(m => !here.includes(m)); toast('أزيلت العلامة') }
    else {
        const text = rangeText(lastLoc.range).replace(/\s+/g, ' ').trim().slice(0, 140)
        cur.marks.push({ cfi: lastLoc.cfi, lc: lastLoc.location?.current, idx: isFXL ? view.renderer.index : undefined,
            label: lastLoc.tocItem?.label || '', text: isFXL ? `صفحة ${cur.page}` : text, t: Date.now() })
        toast('أضيفت علامة')
    }
    saveBooks()
    onRelocate({ detail: lastLoc })
}

// navigation sheet
let curTab = 'toc'
for (const b of document.querySelectorAll('#sh-nav [data-tab]')) b.onclick = () => navTab(b.dataset.tab)
function navTab(tab) {
    curTab = tab
    for (const b of document.querySelectorAll('#sh-nav [data-tab]')) b.classList.toggle('on', b.dataset.tab === tab)
    const body = $('#nav-body')
    if (tab === 'toc') {
        const rows = []
        const walk = (items, lvl) => { for (const it of items || []) { rows.push({ it, lvl }); walk(it.subitems, lvl + 1) } }
        walk(view.book.toc, 0)
        const curHref = lastLoc?.tocItem?.href
        body.innerHTML = rows.length ? rows.map(({ it, lvl }, i) => `<div class="list-item toc-l${Math.min(lvl, 3)} ${it.href === curHref ? 'cur' : ''}" data-i="${i}">${esc(it.label?.trim() || '—')}</div>`).join('')
            : '<p class="mut">لا يحتوي هذا الكتاب على فهرس.</p>'
        body.onclick = e => { const r = rows[e.target.closest('[data-i]')?.dataset.i]; if (r?.it.href) { view.goTo(r.it.href); closeSheets() } }
        body.querySelector('.cur')?.scrollIntoView({ block: 'center' })
    } else if (tab === 'marks') {
        const list = [...cur.marks].sort((a, b) => (a.lc ?? a.idx ?? 0) - (b.lc ?? b.idx ?? 0))
        body.innerHTML = list.length ? list.map((m, i) => `<div class="list-item" data-i="${i}"><button class="x" data-del="${i}">✕</button>${esc(m.text || m.label || 'علامة')}<small>${esc(m.label)}، ${new Date(m.t).toLocaleDateString('ar-SY-u-nu-latn')}</small></div>`).join('')
            : '<p class="mut">لا علامات بعد. اضغط رمز العلامة في الشريط العلوي لتعليم الصفحة الحالية.</p>'
        body.onclick = e => {
            const del = e.target.closest('[data-del]')
            if (del) { cur.marks = cur.marks.filter(m => m !== list[del.dataset.del]); saveBooks(); navTab('marks'); onRelocate({ detail: lastLoc }); return }
            const m = list[e.target.closest('[data-i]')?.dataset.i]
            if (m) { view.goTo(m.cfi); closeSheets() }
        }
    } else {
        const list = [...cur.notes]
        body.innerHTML = list.length ? list.map((n, i) => `<div class="list-item" data-i="${i}"><button class="x" data-del="${i}">✕</button>«${esc(n.text.slice(0, 200))}»${n.note ? `<small>ملاحظة: ${esc(n.note)}</small>` : ''}<small>${esc(n.label || '')}</small></div>`).join('')
            : `<p class="mut">${isFXL ? 'التظليل غير متاح في ملفات PDF والقصص المصورة في هذا الإصدار.' : 'لا تظليل بعد. اضغط مطولا على كلمة ثم حدد النص واختر "تظليل".'}</p>`
        body.onclick = e => {
            const del = e.target.closest('[data-del]')
            if (del) { removeNote(list[del.dataset.del]); navTab('notes'); return }
            const n = list[e.target.closest('[data-i]')?.dataset.i]
            if (n) { view.goTo(n.cfi); closeSheets() }
        }
    }
}

// selection & highlights
function checkSel(doc, index) {
    const sel = doc.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) { if (selCtx?.doc === doc) hideSel(); return }
    const text = sel.toString().trim()
    if (!text) return
    selCtx = { doc, index, range: sel.getRangeAt(0).cloneRange(), text }
    $('#selbar').classList.remove('hidden')
}
function hideSel() { $('#selbar').classList.add('hidden'); selCtx = null }
$('#selbar').addEventListener('click', e => {
    const act = e.target.closest('[data-act]')?.dataset.act
    if (!act || !selCtx) return
    const ctx = selCtx
    if (act === 'copy') copyText(ctx.text)
    if (act === 'find') { openSheet('#sh-search'); $('#q').value = ctx.text.slice(0, 60); doSearch() }
    if (act === 'hl') addNote(ctx, '')
    if (act === 'note') {
        modal(`<h3>ملاحظة</h3><p class="mut">«${esc(ctx.text.slice(0, 200))}»</p><textarea id="note-t"></textarea>
            <div class="acts"><button data-a="ok">حفظ</button><button data-a="x" class="flat">إلغاء</button></div>`, box => {
            box.querySelector('#note-t').focus()
            box.onclick = ev => { const a = ev.target.closest('[data-a]')?.dataset.a; if (a === 'ok') { addNote(ctx, box.querySelector('#note-t').value.trim()); closeModal() } if (a === 'x') closeModal() }
        })
    }
    ctx.doc.getSelection()?.removeAllRanges()
    hideSel()
})
function addNote(ctx, note) {
    const cfi = view.getCFI(ctx.index, ctx.range)
    cur.notes.push({ cfi, index: ctx.index, text: ctx.text.slice(0, 600), note, label: lastLoc?.tocItem?.label || '', t: Date.now() })
    saveBooks()
    view.addAnnotation({ value: cfi })
    toast(note ? 'حُفظت الملاحظة' : 'ظُلّل النص')
}
function removeNote(n) {
    cur.notes = cur.notes.filter(x => x !== n); saveBooks()
    view.deleteAnnotation({ value: n.cfi })
}
function showNote(cfi) {
    const n = cur.notes.find(x => x.cfi === cfi)
    if (!n) return
    modal(`<h3>تظليل</h3><p>«${esc(n.text)}»</p><textarea id="note-t" placeholder="ملاحظتك">${esc(n.note || '')}</textarea>
        <div class="acts"><button data-a="save">حفظ الملاحظة</button><button data-a="del">حذف التظليل</button><button data-a="x" class="flat">إغلاق</button></div>`, box => {
        box.onclick = e => {
            const a = e.target.closest('[data-a]')?.dataset.a
            if (a === 'save') { n.note = box.querySelector('#note-t').value.trim(); saveBooks(); closeModal(); toast('حُفظت') }
            if (a === 'del') { removeNote(n); closeModal() }
            if (a === 'x') closeModal()
        }
    })
}
function redrawNotes() {
    if (!view || isFXL) return
    for (const { index } of view.renderer.getContents?.() || [])
        for (const n of cur.notes) if (n.index === index) view.addAnnotation({ value: n.cfi })
}

// search
let searchGen = 0
$('#q-go').onclick = doSearch
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch() })
async function doSearch() {
    const q = $('#q').value.trim()
    const my = ++searchGen
    const out = $('#q-results'), st = $('#q-status')
    out.innerHTML = ''
    if (!q || !view) return
    const items = []
    const add = (label, ex, go) => {
        items.push(go)
        out.insertAdjacentHTML('beforeend', `<div class="list-item" data-i="${items.length - 1}">${esc(ex.pre)}<mark>${esc(ex.match)}</mark>${esc(ex.post)}<small>${esc(label)}</small></div>`)
    }
    out.onclick = e => { const g = items[e.target.closest('[data-i]')?.dataset.i]; if (g) { g(); closeSheets() } }
    st.textContent = 'جار البحث…'
    try {
        if (isFXL) {
            const pdf = view.book.pdf
            if (!pdf) { st.textContent = 'البحث غير متاح في القصص المصورة (صور بلا نص).'; return }
            const nq = norm(q)
            for (let i = 1; i <= pdf.numPages && items.length < 300; i++) {
                if (my !== searchGen) return
                const t = await pdfPageText(await pdf.getPage(i), nq)
                for (let k = t.indexOf(nq); k >= 0 && items.length < 300; k = t.indexOf(nq, k + nq.length))
                    add(`صفحة ${i}`, { pre: t.slice(Math.max(0, k - 40), k), match: t.slice(k, k + nq.length), post: t.slice(k + nq.length, k + nq.length + 40) }, () => view.goTo(i - 1))
                if (i % 10 === 0) st.textContent = `جار البحث… صفحة ${i} من ${pdf.numPages}`
            }
        } else {
            for await (const r of view.search({ query: q, matchCase: false, matchDiacritics: false, matchWholeWords: false, drawOptions: { color: THEMES[S.theme].fg, width: 2 } })) {
                if (my !== searchGen) return
                if (r === 'done') break
                if (r.progress != null) st.textContent = `جار البحث… ${Math.round(r.progress * 100)}%`
                else if (r.subitems) for (const s of r.subitems) add(r.label || '', s.excerpt, () => view.goTo(s.cfi))
            }
        }
        st.textContent = items.length ? `${items.length} نتيجة` : 'لا توجد نتائج. في ملفات PDF الممسوحة ضوئيا لا يوجد نص قابل للبحث.'
    } catch (e) { st.textContent = 'تعذر البحث: ' + (e?.message || e) }
}

// PDF text: items come in content-stream order, which for many Arabic PDFs is visual
// (right-to-left runs reversed). Build both orders per line and keep the one that matches.
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
async function pdfPageText(page, nq) {
    const { items } = await page.getTextContent()
    const lines = []
    let y = null, line = []
    for (const it of items) {
        const iy = Math.round(it.transform?.[5] ?? 0)
        if (y !== null && Math.abs(iy - y) > 2) { lines.push(line); line = [] }
        y = iy; line.push(it.str)
        if (it.hasEOL) { lines.push(line); line = []; y = null }
    }
    lines.push(line)
    const clean = t => norm(t.replace(BIDI, '')).replace(/\s+/g, ' ')
    const fwd = clean(lines.map(l => l.join('')).join(' '))
    const rev = clean(lines.map(l => [...l].reverse().join('')).join(' '))
    const count = t => t.split(nq).length - 1
    return count(rev) > count(fwd) ? rev : fwd
}

// display settings
function fxlFilter() {
    const g = S.gray ? 'grayscale(1) ' : '', c = `contrast(${S.contrast})`
    if (cur?.fmt === 'CBZ') return S.theme === 'color' ? 'none' : isDay(S.theme) ? `${g}${c}` : `${g}${c} brightness(.62)`
    return 'none'
}
function wrapFilter() { $('#view-wrap').style.filter = '' }
// PDF pages are recoloured once when painted (see foliate/pdf.js), not filtered live: black ink becomes the
// theme's text colour and white paper its background, with contrast and e-paper grey levels baked in
function pdfLook() {
    const T = THEMES[S.theme], q = S.eink && GRAY.has(S.theme)
    const key = S.theme === 'color' ? '' : `${S.theme}|${S.gray}|${S.contrast}|${q}`
    const prev = globalThis.__pdfLook?.key || ''
    if (key === prev) return
    if (!key) globalThis.__pdfLook = null
    else {
        const ch = (h, i) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16), L = { key, gray: S.gray, r: new Uint8ClampedArray(256), g: new Uint8ClampedArray(256), b: new Uint8ClampedArray(256) }
        for (let v = 0; v < 256; v++) {
            let x = Math.min(1, Math.max(0, (v / 255 - .5) * S.contrast + .5))
            if (q) x = Math.round(x * 15) / 15
            ;['r', 'g', 'b'].forEach((k, i) => { L[k][v] = ch(T.fg, i) + (ch(T.bg, i) - ch(T.fg, i)) * x })
        }
        globalThis.__pdfLook = L
    }
    if (view && isFXL && cur?.fmt !== 'CBZ') { const r = view.renderer; r.setAttribute('zoom', r.getAttribute('zoom') || 'fit-page') }
}
function bookCSS() {
    const T0 = THEMES[S.theme], day = isDay(S.theme)
    const T = { ...T0, fg: S.tcon < 100 ? `color-mix(in srgb, ${T0.fg} ${S.tcon}%, ${T0.bg})` : T0.fg }
    const fam = { amiri: "'Amiri', serif", naskh: "'Naskh', serif", sans: 'system-ui, sans-serif' }[S.font]
    const faces = fam ? `@font-face{font-family:'Amiri';src:url(${ROOT}fonts/Amiri-Regular.ttf)}@font-face{font-family:'Amiri';font-weight:700;src:url(${ROOT}fonts/Amiri-Bold.ttf)}
        @font-face{font-family:'Naskh';src:url(${ROOT}fonts/NotoNaskhArabic-Regular.ttf)}@font-face{font-family:'Naskh';font-weight:700;src:url(${ROOT}fonts/NotoNaskhArabic-Bold.ttf)}` : ''
    const stroke = [0, .25, .45, .7][S.bold]
    const img = S.theme === 'color' ? 'none' : day ? 'grayscale(1) contrast(1.05)' : 'grayscale(1) brightness(.72)'
    const indent = { none: 'text-indent: 0 !important;', indent: 'text-indent: 1.6em !important;' }[S.indent] || ''
    const space = { 0: 'margin-block: 0 !important;', s: 'margin-block: 0 .5em !important;', l: 'margin-block: 0 1.1em !important;' }[S.pspace] || ''
    return `@namespace epub "http://www.idpf.org/2007/ops";
    ${faces}
    html { color-scheme: ${day ? 'light' : 'dark'}; background: ${T.bg} !important; color: ${T.fg} !important; font-size: ${S.size}% !important }
    body { background: transparent !important; color: ${T.fg} !important; line-height: ${S.lh} !important; ${stroke ? `-webkit-text-stroke: ${stroke}px ${T.fg};` : ''}
        -webkit-font-smoothing: antialiased; }
    body * { color: inherit !important; background-color: transparent !important; border-color: ${T.mut} !important }
    p, li, blockquote, dd, div, span { line-height: inherit !important }
    ${fam ? `body, body *:not(code):not(pre) { font-family: ${fam} !important }` : ''}
    p, li, blockquote, dd { text-align: ${S.align} !important; -webkit-hyphens: auto; hyphens: auto; widows: 2; orphans: 2 }
    p { ${indent} ${space} }
    a:link, a:visited { text-decoration: underline; text-decoration-thickness: 1px }
    img, svg, video, image { filter: ${img} !important; ${day ? 'mix-blend-mode: multiply;' : ''} }
    ::selection { background: ${T.sel} }
    pre { white-space: pre-wrap !important }
    aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none }`
}

// ---- zoom for PDF and comics (ReadEra / Moon+ style): fit page, fit width, crop margins, free zoom, locked alignment
let edge = 'top', appliedScale = 0, scrollBound = false
const zoomCfg = () => (cur.z ||= { mode: S.zoomMode, zoom: 1.5, lock: false, left: null })
function pageDocs() {
    return (view?.renderer?.getContents?.() || []).filter(c => c.doc?.querySelector?.('meta[name="viewport"], img'))
}
function pageSize() {
    const doc = pageDocs()[0]?.doc
    const m = doc?.querySelector('meta[name="viewport"]')?.getAttribute('content') || ''
    const w = +(m.match(/width=([\d.]+)/) || [])[1], h = +(m.match(/height=([\d.]+)/) || [])[1]
    if (w && h) return { w, h }
    const img = doc?.querySelector('img')
    return img?.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null
}
const twoUp = () => { const el = view.renderer; return el.clientWidth > el.clientHeight && S.spread !== 'single' && pageDocs().length > 1 }
function fitScale(width) {
    const p = pageSize(), el = view.renderer
    if (!p) return 1
    const n = twoUp() ? 2 : 1
    return width ? el.clientWidth / (p.w * n) : Math.min(el.clientWidth / (p.w * n), el.clientHeight / p.h)
}
function curScale() {
    const z = zoomCfg()
    if (z.mode === 'fit-page') return fitScale()
    if (z.mode === 'fit-width') return fitScale(true)
    return appliedScale || fitScale()
}
// free zoom; a page that would overflow the screen by only a sliver is fitted to the height,
// otherwise the next tap would scroll a few lines and show nearly the same page again
function customScale(zoom) {
    const sc = fitScale() * zoom, p = pageSize(), h = view.renderer.clientHeight
    if (p && !twoUp()) { const over = p.h * sc - h; if (over > 0 && over < h * .2) return h / p.h }
    return sc
}
function setScale(sc) {
    if (appliedScale && Math.abs(appliedScale - sc) / sc < .01) return
    appliedScale = sc
    view.renderer.setAttribute('zoom', String(sc))
}
function setZoom(patch) {
    const z = Object.assign(zoomCfg(), patch)
    if (z.mode === 'custom') z.zoom = Math.min(4, Math.max(1, z.zoom))
    saveBooks(); applyZoom()
    if (!$('#sh-aa').classList.contains('hidden')) renderAa()
}
function applyZoom() {
    const el = view.renderer, z = zoomCfg()
    el.setAttribute('dir', 'ltr')   // page order is placed by the book's direction; the host must not mirror it
    if (!scrollBound) {
        scrollBound = true
        let st
        el.addEventListener('scroll', () => { clearTimeout(st); st = setTimeout(() => {
            const room = el.scrollWidth - el.clientWidth
            if (room > 4 && !zoomCfg().lock) zoomCfg().left = el.scrollLeft / room
        }, 200) }, { passive: true })
    }
    el.style.overflowX = z.lock ? 'hidden' : ''
    if (z.mode === 'fit-page' || z.mode === 'fit-width') { appliedScale = 0; el.setAttribute('zoom', z.mode) }
    else if (z.mode === 'custom') setScale(customScale(z.zoom))
    else if (z.mode === 'crop') cropNow()
}
// bounding box of the ink on the current page, as fractions of the page
async function contentBox() {
    const shown = c => { const fe = c.doc?.defaultView?.frameElement; return fe && fe.style.display !== 'none' && fe.parentElement?.style.display !== 'none' }
    for (let i = 0; i < 25; i++) {
        const c = pageDocs().find(shown)
        const src = c?.doc?.querySelector('canvas') || c?.doc?.querySelector('img')
        const w0 = src?.width || src?.naturalWidth, h0 = src?.height || src?.naturalHeight
        if (src && w0 > 10 && (src.tagName !== 'IMG' || src.complete)) {
            const W = 200, H = Math.max(1, Math.round(W * h0 / w0))
            const cv = document.createElement('canvas'); cv.width = W; cv.height = H
            const ctx = cv.getContext('2d', { willReadFrequently: true })
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.drawImage(src, 0, 0, W, H)
            const d = ctx.getImageData(0, 0, W, H).data
            const col = new Uint16Array(W), row = new Uint16Array(H)
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                const k = (y * W + x) * 4
                if (d[k] * .3 + d[k + 1] * .59 + d[k + 2] * .11 < 190) { col[x]++; row[y]++ }
            }
            const first = a => a.findIndex(v => v > 1)
            const last = a => { for (let j = a.length - 1; j >= 0; j--) if (a[j] > 1) return j; return -1 }
            const l = first(col), r = last(col), t = first(row), b = last(row)
            if (l < 0 || r - l < W * .2) return null
            const pad = .015
            return { l: Math.max(0, l / W - pad), r: Math.min(1, (r + 1) / W + pad), t: Math.max(0, t / H - pad), b: Math.min(1, (b + 1) / H + pad) }
        }
        await new Promise(res => setTimeout(res, 120))
    }
    return null
}
async function cropNow() {
    const el = view.renderer
    if (twoUp()) { appliedScale = 0; el.setAttribute('zoom', 'fit-page'); return null }
    const box = await contentBox(), p = pageSize()
    if (!box || !p) { appliedScale = 0; el.setAttribute('zoom', 'fit-width'); return null }
    // like ReadEra: the margins go, the whole text block stays on screen (no scrolling inside the page)
    const bw = (box.r - box.l) * p.w, bh = (box.b - box.t) * p.h
    const sc = Math.min(4, Math.max(fitScale(), Math.min(el.clientWidth / bw, el.clientHeight / bh)))
    setScale(sc)
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    el.scrollLeft = Math.max(0, box.l * p.w * sc - (el.clientWidth - bw * sc) / 2)
    el.scrollTop = Math.max(0, box.t * p.h * sc - (el.clientHeight - bh * sc) / 2)
    return { box, p, sc }
}
function fxlAfterTurn() {
    const z = zoomCfg(), goingBack = edge === 'bottom'
    edge = 'top'
    requestAnimationFrame(async () => {
        if (!view) return
        const el = view.renderer
        let crop = null
        if (z.mode === 'crop') crop = await cropNow()
        else if (z.mode === 'custom') setScale(customScale(z.zoom))
        await new Promise(r => requestAnimationFrame(r))
        const roomX = el.scrollWidth - el.clientWidth
        if (roomX > 4 && !crop) el.scrollLeft = z.left != null ? z.left * roomX : roomX / 2
        if (!crop) el.scrollTop = goingBack ? el.scrollHeight : 0
    })
}

const partStyle = document.head.appendChild(document.createElement('style'))
let applyT
function applyRenderer() {
    if (!view?.renderer) return
    const r = view.renderer
    if (isFXL) {
        partStyle.textContent = `foliate-view::part(filter) { filter: ${fxlFilter()} }`; wrapFilter()
        applyZoom()
    } else {
        partStyle.textContent = ''
        r.setAttribute('flow', S.flow)
        r.setAttribute('gap', S.side + '%')
        r.setAttribute('margin', S.vmar + 'px')
        r.setAttribute('max-inline-size', '820px')
        r.setAttribute('max-column-count', S.cols === 'one' ? '1' : '2')
        r.setStyles?.(bookCSS())
        redrawNotes()
    }
}
// sliders apply while dragging, at most every 120 ms
const applySoon = () => { clearTimeout(applyT); applyT = setTimeout(() => { applyTheme(); applyRenderer() }, 120) }

function seg(key, opts, label, help = '', val = S[key]) {
    return `<div class="setting"><label>${label}</label><div class="seg" data-key="${key}">${opts.map(([v, t]) =>
        `<button data-v="${v}" class="${String(val) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>${help ? `<small>${help}</small>` : ''}</div>`
}
const slider = (id, label, val, min, max, stepV, shown, help = '') => `<div class="setting"><label>${label}: <b id="${id}-v">${shown}</b></label>
    <div class="row"><button class="flat" data-nudge="${id}" data-d="-1" aria-label="أقل">−</button><input type="range" id="${id}" min="${min}" max="${max}" step="${stepV}" value="${val}" class="grow"><button class="flat" data-nudge="${id}" data-d="1" aria-label="أكثر">+</button></div>${help ? `<small>${help}</small>` : ''}</div>`
let aaTab = { fxl: 'zoom', flow: 'text' }
const themeBtn = ([k, t]) => `<button data-v="${k}" class="theme-btn ${S.theme === k ? 'on' : ''}"><i style="background:${t.bg};color:${t.fg}"><span>أبجد</span><em style="background:${t.fg}"></em><em style="background:${t.fg}"></em></i>${t.name}</button>`
function renderAa() {
    const kind = isFXL ? 'fxl' : 'flow'
    const tabs = isFXL ? [['zoom', 'التكبير'], ['page', 'الصفحة'], ['look', 'الأنماط'], ['light', 'الإضاءة']] : [['text', 'النص'], ['page', 'الصفحة'], ['look', 'الأنماط'], ['light', 'الإضاءة']]
    $('#aa-tabs').innerHTML = tabs.map(([k, t]) => `<button data-aatab="${k}" class="${aaTab[kind] === k ? 'on' : ''}">${t}</button>`).join('')
    const tab = aaTab[kind]
    let html = ''
    if (tab === 'light') {
        const hours = Array.from({ length: 24 }, (_, h) => h)
        const hsel = (id, v) => `<select id="${id}">${hours.map(h => `<option value="${h}" ${h === v ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`
        html = `<div class="cols2"><div>
            <div class="setting"><label>إضاءة الشاشة: <b id="light-v">${S.light == null ? 'النظام' : S.light + '%'}</b></label>
                <div class="row"><button class="flat" data-nudge="light" data-d="-1" aria-label="أقل">−</button><input type="range" id="light" min="1" max="100" step="1" value="${S.light ?? 50}" class="grow"><button class="flat" data-nudge="light" data-d="1" aria-label="أكثر">+</button></div>
                <button class="flat" data-a="syslight" style="min-height:36px;padding:2px 0">${S.light == null ? 'ضبط الإضاءة يدويا' : 'العودة إلى إضاءة النظام'}</button></div>
            ${slider('warm', `دفء الضوء (${isDay(S.theme) ? 'للنهار' : 'لليل'})`, warmNow(), 0, 100, 5, warmNow() + '%', 'ضوء كهرماني كإضاءة قارئات الحبر الدافئة. يُحفظ دفء النهار والليل كل على حدة.')}
            ${A ? `<div class="switch ${S.autoLight ? 'on' : ''}" data-sw="autoLight"><div class="grow">إضاءة تلقائية حسب ضوء الغرفة<small>يقرأ حساس الضوء في الجهاز ويضبط الإضاءة وحده كقارئات الحبر الحديثة، ويعتم أكثر في الظلام.</small></div><i></i></div>` : ''}
            ${slider('dim', 'تعتيم إضافي', S.dim, 0, 80, 5, S.dim + '%', 'يعتم الشاشة أكثر من أقل إضاءة يسمح بها الجهاز، للقراءة في الظلام التام.')}</div>
            <div>${slider('tcon', 'تباين النص', S.tcon, 55, 100, 5, S.tcon + '%', 'خفّضه ليلا: نص أهدأ يقل معه الوهج حول الحروف. للكتب النصية.')}
            <div class="switch ${S.autoNight ? 'on' : ''}" data-sw="autoNight"><div class="grow">الوضع الليلي التلقائي<small>ينتقل إلى نمطك الليلي (${THEMES[S.night]?.name || ''}) ويعود للنهاري في الوقت الذي تحدده.</small></div><i></i></div>
            <div class="row" style="padding:10px 0"><span class="mut">من</span>${hsel('nightFrom', S.nightFrom)}<span class="mut">إلى</span>${hsel('nightTo', S.nightTo)}</div></div></div>`
    } else if (tab === 'look') {
        html = `<div class="setting"><label>أنماط النهار</label><div class="seg themes" data-key="theme">${Object.entries(THEMES).filter(([k, t]) => t.day && k !== 'color').map(themeBtn).join('')}</div></div>
            <div class="setting"><label>أنماط الليل</label><div class="seg themes" data-key="theme">${Object.entries(THEMES).filter(([, t]) => !t.day).map(themeBtn).join('')}</div>
            <small>للقراءة في الظلام: "حبر الليل" تباين منخفض ورمادي دافئ مثل قارئ الحبر ليلا، و"كهرماني" بلا ضوء أزرق تقريبا. زر القمر يبدّل بين آخر نمط نهاري وآخر نمط ليلي.</small></div>
            <div class="switch ${S.eink ? 'on' : ''}" data-sw="eink"><div class="grow">محاكاة شاشة الحبر<small>16 درجة رمادي فقط كلوح الحبر الحقيقي، مع انتشار خفيف للحبر حول الحروف. تعمل في الأنماط الرمادية: ورق الحبر، حبر فحمي، أسود، حبر الليل.</small></div><i></i></div>
            <div class="switch ${S.front ? 'on' : ''}" data-sw="front"><div class="grow">الإضاءة الأمامية<small>ضوء ناعم يسقط من أسفل الشاشة على الورق كما في القارئات ذات الإضاءة الأمامية.</small></div><i></i></div>
            <div class="cols2"><div>${seg('grain', [[0, 'بلا'], [1, 'خفيف'], [2, 'متوسط'], [3, 'واضح']], 'ملمس الورق')}
            ${seg('turnFx', [['wipe', 'تقليب بالحبر'], ['none', 'فوري']], 'تقليب الصفحة', 'بالحبر: تُرسم الصفحة الجديدة من الأعلى للأسفل في خمس الثانية كشاشات الحبر الحديثة.')}
            ${seg('flash', [[0, 'بلا'], [1, 'كل صفحة'], [3, 'كل 3'], [6, 'كل 6'], [10, 'كل 10']], 'وميض التحديث', 'يقلد وميض شاشة الحبر. اتركه "بلا" ليلا.')}</div>
            <div>${A ? seg('vol', [[true, 'مفعّلة'], [false, 'معطلة']], 'أزرار الصوت لتقليب الصفحات') : ''}</div></div>`
    } else if (tab === 'text') {
        html = `<div class="cols2"><div>${seg('font', [['book', 'خط الكتاب'], ['amiri', 'أميري'], ['naskh', 'نسخ'], ['sans', 'بسيط']], 'الخط')}
            ${slider('size', 'حجم الخط', S.size, 70, 240, 5, S.size + '%')}</div>
            <div>${seg('lh', [[1.4, 'متقارب'], [1.7, 'عادي'], [2, 'واسع'], [2.4, 'أوسع']], 'تباعد الأسطر')}
            ${seg('bold', [[0, 'عادي'], [1, '+1'], [2, '+2'], [3, '+3']], 'تغميق الحروف', 'كخاصية embolden في قارئات الحبر.')}</div></div>`
    } else if (tab === 'page' && !isFXL) {
        html = `<div class="cols2"><div>${seg('align', [['justify', 'ضبط الطرفين'], ['start', 'بداية السطر'], ['center', 'وسط']], 'محاذاة النص')}
            ${slider('side', 'الهامش الجانبي', S.side, 0, 18, 1, S.side + '%')}
            ${slider('vmar', 'الهامش العلوي والسفلي', S.vmar, 10, 90, 5, S.vmar + ' بكسل')}</div>
            <div>${seg('indent', [['book', 'كما في الكتاب'], ['none', 'بلا'], ['indent', 'مسافة بادئة']], 'بداية الفقرة')}
            ${seg('pspace', [['book', 'كما في الكتاب'], [0, 'بلا'], ['s', 'صغيرة'], ['l', 'كبيرة']], 'المسافة بين الفقرات')}
            ${seg('flow', [['paginated', 'صفحات'], ['scrolled', 'تمرير عمودي']], 'طريقة القراءة', 'الصفحات أقرب لقارئ الحبر، والتمرير كلفافة متصلة.')}
            ${seg('cols', [['two', 'عمودان'], ['one', 'عمود واحد']], 'الوضع الأفقي')}</div></div>`
    } else if (tab === 'zoom') {
        const z = zoomCfg(), pct = Math.round((z.mode === 'custom' ? z.zoom : curScale() / fitScale()) * 100)
        const zb = (m, icon, t) => `<button data-zmode="${m}" class="${z.mode === m ? 'on' : ''}"><svg class="i"><use href="#i-${icon}"/></svg>${t}</button>`
        html = `<div class="setting"><label>ملاءمة الصفحة</label><div class="zbtns">
            ${zb('fit-page', 'zfit', 'الصفحة كاملة')}${zb('fit-width', 'zwidth', 'عرض الصفحة')}${zb('crop', 'zcrop', 'قص الهوامش')}${zb('custom', 'zplus', 'تكبير حر')}</div>
            <small>"قص الهوامش" يحسب حدود النص في كل صفحة ويكبّرها لتملأ الشاشة. ويمكنك التكبير بإصبعين على الصفحة.</small></div>
            <div class="cols2"><div><div class="setting"><label>نسبة التكبير</label><div class="zrow" dir="ltr">
                <button data-zstep="-0.25" aria-label="تصغير">−</button><input type="range" id="zoom" min="100" max="400" step="5" value="${pct}" class="grow"><b id="zoom-v">${pct}%</b><button data-zstep="0.25" aria-label="تكبير">+</button></div></div></div>
            <div><div class="switch ${z.lock ? 'on' : ''}" data-zlock><div class="grow">قفل المحاذاة<small>بعد التكبير حرّك الصفحة أفقيا حتى يستقيم النص ثم اقفل: تبقى المحاذاة نفسها في كل الصفحات، والنقر ينزل داخل الصفحة قبل الانتقال للتالية.</small></div><i></i></div></div></div>`
    } else {
        html = `<div class="cols2"><div>
            ${seg('pdir', [['rtl', 'من اليمين'], ['ltr', 'من اليسار']], 'اتجاه تقليب الصفحات')}
            ${seg('spread', [['auto', 'صفحتان'], ['single', 'صفحة واحدة']], 'الوضع الأفقي')}</div>
            <div>${slider('contrast', 'التباين', S.contrast, .8, 2, .05, S.contrast.toFixed(2), 'لتغميق الكتب الباهتة أو الممسوحة ضوئيا.')}
            ${seg('gray', [[true, 'رمادي'], [false, 'ألوان']], 'الألوان')}</div></div>`
    }
    $('#aa-body').innerHTML = html
}
function reopenCurrent() { const b2 = cur; closeSheets(); closeView(); openBook(b2) }
$('#aa-tabs').addEventListener('click', e => {
    const t = e.target.closest('[data-aatab]')?.dataset.aatab
    if (t) { aaTab[isFXL ? 'fxl' : 'flow'] = t; renderAa() }
})
$('#aa-body').addEventListener('click', e => {
    if (e.target.closest('[data-a="syslight"]')) {
        if (S.light == null) { S.light = 50; A?.setBrightness(.5) } else { S.light = null; A?.setBrightness(-1) }
        saveSettings(); return renderAa()
    }
    const sw = e.target.closest('[data-sw]')?.dataset.sw
    if (sw) { S[sw] = !S[sw]; saveSettings(); autoWas = null; autoNightTick(); applyAutoLight(); applyTheme(); applyRenderer(); return renderAa() }
    const zm = e.target.closest('[data-zmode]')?.dataset.zmode
    if (zm) return setZoom({ mode: zm, ...(zm === 'custom' ? { zoom: Math.max(1.25, curScale() / fitScale()) } : {}) })
    const zs = e.target.closest('[data-zstep]')?.dataset.zstep
    if (zs) return setZoom({ mode: 'custom', zoom: (zoomCfg().mode === 'custom' ? zoomCfg().zoom : curScale() / fitScale()) + +zs })
    if (e.target.closest('[data-zlock]')) {
        const z = zoomCfg(), el = view.renderer, room = el.scrollWidth - el.clientWidth
        if (!z.lock && room > 4) z.left = el.scrollLeft / room
        setZoom({ lock: !z.lock }); toast(zoomCfg().lock ? 'قُفلت المحاذاة' : 'المحاذاة حرة'); return
    }
    const nd = e.target.closest('[data-nudge]')
    if (nd) {
        const inp = $('#' + nd.dataset.nudge)
        inp.value = Math.min(+inp.max, Math.max(+inp.min, +inp.value + +nd.dataset.d * +inp.step))
        inp.dispatchEvent(new Event('input', { bubbles: true })); saveSettings(); return
    }
    const b = e.target.closest('.seg button'); if (!b) return
    const key = b.closest('.seg').dataset.key
    let v = b.dataset.v
    v = v === 'true' ? true : v === 'false' ? false : isNaN(+v) ? v : +v
    if (key === 'pdir') { if (rtl === (v === 'rtl')) return; cur.dir = v; saveBooks(); return reopenCurrent() }
    if (key === 'spread') { if (S.spread === v) return; S.spread = v; saveSettings(); return reopenCurrent() }
    if (key === 'theme') { if (S.lookSaved) { Object.assign(S, S.lookSaved); S.lookSaved = null } S[isDay(v) ? 'day' : 'night'] = v }
    S[key] = v
    settingsChanged()
})
$('#aa-body').addEventListener('input', e => {
    const id = e.target.id, v = +e.target.value
    if (id === 'zoom') { $('#zoom-v').textContent = v + '%'; clearTimeout(applyT); applyT = setTimeout(() => setZoom({ mode: 'custom', zoom: v / 100 }), 150); return }
    if (id === 'light') { S.light = v; $('#light-v').textContent = v + '%'; A?.setBrightness(v / 100); return }
    if (!['size', 'side', 'vmar', 'contrast', 'warm', 'dim', 'tcon'].includes(id)) return
    S[id] = v
    $('#' + id + '-v').textContent = id === 'vmar' ? v + ' بكسل' : id === 'contrast' ? v.toFixed(2) : v + '%'
    if (id === 'warm') { S[isDay(S.theme) ? 'warm' : 'warmN'] = v; return applyTheme() }
    if (id === 'dim') return applyTheme()
    applySoon()
})
$('#aa-body').addEventListener('change', e => {
    if (e.target.type === 'range' && e.target.id !== 'zoom') saveSettings()
    if (e.target.id === 'nightFrom' || e.target.id === 'nightTo') { S[e.target.id] = +e.target.value; saveSettings(); autoWas = null; autoNightTick() }
})
function settingsChanged() {
    saveSettings(); applyTheme(); applyRenderer(); renderAa()
    A?.setReading(!!view, S.vol)
}
// keep "pdir" segment showing the active direction
Object.defineProperty(S, 'pdir', { get: () => rtl ? 'rtl' : 'ltr', enumerable: false })

// ---------- native callbacks ----------
// ---------- translation (on-device, Google ML Kit through the native bridge) ----------
// split: original and translation side by side (landscape) or stacked (portrait); replace: the translation takes the page
const TR_LANGS = [['ar', 'العربية'], ['en', 'الإنجليزية'], ['fr', 'الفرنسية'], ['de', 'الألمانية'], ['es', 'الإسبانية'], ['it', 'الإيطالية'],
    ['tr', 'التركية'], ['ru', 'الروسية'], ['fa', 'الفارسية'], ['ur', 'الأردية'], ['id', 'الإندونيسية'], ['ms', 'الملايوية'], ['zh', 'الصينية'], ['ja', 'اليابانية']]
const RTL_LANGS = new Set(['ar', 'fa', 'ur', 'he'])
let trMode = 'off', trTok = 0, trT = 0, trN = 0, trUsed = ''
const trCache = new Map(), trWait = new Map()
const langName = c => TR_LANGS.find(l => l[0] === c)?.[1] || c
function guessLang(t) {
    const n = re => (t.match(re) || []).length
    const c = { ar: n(/[\u0600-\u06ff]/g), ru: n(/[\u0400-\u04ff]/g), zh: n(/[\u4e00-\u9fff]/g), ja: n(/[\u3040-\u30ff]/g), en: n(/[a-z]/gi) }
    if (c.ja > 20) return 'ja'
    const [lang, count] = Object.entries(c).sort((a, b) => b[1] - a[1])[0]
    return count ? lang : 'en'
}
function machine(text, from, to) {
    return new Promise((res, rej) => {
        if (!A?.translate) return rej(new Error('الترجمة تعمل داخل التطبيق على الجهاز'))
        const id = 't' + (++trN); trWait.set(id, { res, rej }); A.translate(id, text, from, to, S.trEngine)
    })
}
// long paragraphs go in pieces of whole sentences
const pieces = p => p.length <= 1200 ? [p] : p.match(/[^.!?؟\n]+[.!?؟]*\s*/g).reduce((a, x) => { (a.length && (a[a.length - 1] + x).length <= 1200) ? a[a.length - 1] += x : a.push(x); return a }, [])
async function pdfParas(i) {
    const pdf = view?.book?.pdf; if (!pdf || i < 0 || i >= pdf.numPages) return []
    const tc = await (await pdf.getPage(i + 1)).getTextContent()
    const lines = []; let line = ''
    for (const it of tc.items) { if (it.str) line += it.str; if (it.hasEOL) { lines.push(line.trim()); line = '' } }
    if (line.trim()) lines.push(line.trim())
    const out = []; let p = ''
    for (const l of lines) {
        if (!l) { if (p) out.push(p); p = ''; continue }
        p = p ? (p.endsWith('-') ? p.slice(0, -1) + l : p + ' ' + l) : l
        if (/[.!?؟:»"”]$/.test(l) && p.length > 80) { out.push(p); p = '' }
    }
    if (p) out.push(p)
    return out
}
function rangeParas(r) {
    if (!r?.cloneContents) return []
    const frag = r.cloneContents(), out = []
    frag.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,dd,dt,td,figcaption').forEach(b => {
        if (b.querySelector('p,li,blockquote')) return
        const t = b.textContent.replace(/\s+/g, ' ').trim(); if (t) out.push(t)
    })
    if (!out.length) { const t = frag.textContent.replace(/\s+/g, ' ').trim(); if (t) out.push(t) }
    return out
}
const trKey = (loc, from, to) => `${cur?.id}|${loc}|${from}|${to}`
async function translateParas(paras, to0, onPara) {
    const from = S.trFrom === 'auto' ? guessLang(paras.join(' ').slice(0, 3000)) : S.trFrom
    // a book already in the target language goes to English (or Arabic for an English book)
    const to = from === to0 ? (from === 'ar' ? 'en' : 'ar') : to0
    const out = []
    for (const p of paras) {
        let t = ''
        for (const x of pieces(p)) t += (t ? ' ' : '') + await machine(x, from, to)
        out.push(t); onPara?.(t, out.length, to)
    }
    return { from, to, out, via: trUsed }
}
function trRender(html) { $('#tr-body').innerHTML = html }
async function refreshTr() {
    if (trMode === 'off' || !view) return
    const tok = ++trTok, to = S.trTo
    $('#tr-body').dir = RTL_LANGS.has(to) ? 'rtl' : 'ltr'
    $('#tr-body').style.setProperty('--trsize', Math.round(19 * S.size / 100) + 'px')
    const idx = isFXL ? (view.renderer.index ?? 0) : -1
    if (isFXL && cur.fmt === 'CBZ') return trRender('<p class="tr-wait">هذا الكتاب صور فقط، لا نص فيه للترجمة.</p>')
    const loc = isFXL ? 'p' + idx : lastLoc?.cfi
    const key = trKey(loc, S.trFrom, to), hit = trCache.get(key)
    if (hit) { show(hit); ahead(); return }
    const paras = isFXL ? await pdfParas(idx) : rangeParas(lastLoc?.range)
    if (tok !== trTok) return
    if (!paras.length) { $('#tr-state').textContent = ''; return trRender('<p class="tr-wait">لا نص في هذه الصفحة. إن كان الكتاب مصورا (صور صفحات بلا نص) فلا يمكن ترجمته.</p>') }
    $('#tr-state').textContent = 'جار الترجمة'
    trRender('<p class="tr-wait">جار الترجمة</p>')
    const slow = setTimeout(() => { if (tok === trTok && !$('#tr-body p:not(.tr-wait)')) trRender('<p class="tr-wait">جار تجهيز حزمة اللغة. أول مرة لكل لغة تُنزَّل حزمة نحو 30 ميغا وتحتاج إنترنت، ثم تعمل الترجمة بلا إنترنت.</p>') }, 2500)
    try {
        const shown = []
        const r = await translateParas(paras, to, (t, i, to2) => { $('#tr-body').dir = RTL_LANGS.has(to2) ? 'rtl' : 'ltr'; if (tok !== trTok) throw 0; shown.push(t); trRender(shown.map(x => `<p>${esc(x)}</p>`).join('') + (shown.length < paras.length ? '<p class="tr-wait">…</p>' : '')) })
        trCache.set(key, r); while (trCache.size > 80) trCache.delete(trCache.keys().next().value)
        if (tok === trTok) { show(r); ahead() }
    } catch (e) {
        if (e === 0 || tok !== trTok) return
        $('#tr-state').textContent = ''
        trRender(`<p class="tr-wait">تعذرت الترجمة: ${esc(e?.message || e)}</p>`)
    } finally { clearTimeout(slow) }
    function show(r) { $('#tr-body').dir = RTL_LANGS.has(r.to) ? 'rtl' : 'ltr'; $('#tr-state').textContent = `${langName(r.from)} ← ${langName(r.to)}${r.via === 'net' ? '، عبر الإنترنت' : r.via === 'device' ? '، على الجهاز' : ''}`; trRender(r.out.map(x => `<p>${esc(x)}</p>`).join('')) }
    // the next PDF page is translated in the background so the turn shows it at once
    function ahead() {
        if (!isFXL) return
        const n = idx + 1, k = trKey('p' + n, S.trFrom, to)
        if (trCache.has(k)) return
        pdfParas(n).then(p => p.length && tok === trTok ? translateParas(p, to) : null).then(r => { if (r) trCache.set(k, r) }).catch(() => {})
    }
}
function trSoon() { clearTimeout(trT); trT = setTimeout(refreshTr, 180) }
function setTr(m, quiet) {
    trMode = m; trTok++
    $('#reader').classList.toggle('tr-split', m === 'split'); $('#reader').classList.toggle('tr-replace', m === 'replace')
    $('#trpane').classList.toggle('hidden', m === 'off'); $('#r-tr').classList.toggle('on', m !== 'off')
    if (m === 'off') { trRender(''); for (const w of trWait.values()) w.rej(0); trWait.clear(); return }
    if (!quiet) refreshTr()
}
function trSheet() {
    const opts = (sel, auto) => (auto ? `<option value="auto" ${sel === 'auto' ? 'selected' : ''}>تلقائي</option>` : '') + TR_LANGS.map(([c, n]) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${n}</option>`).join('')
    const mb = (m, t, d) => `<button class="${trMode === m ? 'solid' : ''}" data-trm="${m}" style="text-align:start;display:block;width:100%;margin-bottom:6px"><b>${t}</b><br><small>${d}</small></button>`
    modal(`<h3>ترجمة الكتاب</h3>
        ${mb('split', 'نصفان: الأصل والترجمة', 'الشاشة تنقسم نصفين، جنبا إلى جنب بالعرض وفوق وتحت بالطول')}
        ${mb('replace', 'ترجمة الصفحة', 'الترجمة تأخذ مكان الصفحة، وتقلب كالمعتاد بالنقر على الأطراف')}
        ${mb('off', 'بلا ترجمة', 'عرض الكتاب الأصلي فقط')}
        <div class="row" style="gap:10px;margin-top:8px"><label class="grow">من<br><select id="tr-from">${opts(S.trFrom, true)}</select></label><label class="grow">إلى<br><select id="tr-to">${opts(S.trTo)}</select></label></div>
        <div class="setting" style="margin-top:10px"><label>طريقة الترجمة</label><div class="seg" id="tr-eng">${[['auto', 'الإنترنت أولا'], ['device', 'على الجهاز فقط']].map(([v, t]) => `<button data-eng="${v}" class="${S.trEngine === v ? 'on' : ''}">${t}</button>`).join('')}</div>
        <small>الإنترنت أولا: إذا كان التاب متصلا تُرسل فقرات الصفحة إلى ترجمة Google فتكون أدق، وإن لم يكن متصلا أو تعذر الاتصال يترجم من الحزمة المحمّلة على الجهاز. على الجهاز فقط: لا يخرج نص الكتاب من التاب.</small></div>
        <p class="mut" style="font-size:13px">حزمة الجهاز: أول مرة لكل لغة تُنزَّل نحو 30 ميغا، ثم تعمل بلا إنترنت. الكتب المصورة بلا نص لا تُترجم.</p>
        <div class="acts"><button onclick="document.getElementById('modal').classList.add('hidden')">إغلاق</button></div>`, box => {
        box.querySelectorAll('[data-trm]').forEach(b => b.onclick = () => { closeModal(); setTr(b.dataset.trm) })
        const ch = () => { S.trFrom = $('#tr-from').value; S.trTo = $('#tr-to').value; saveSettings(); if (trMode !== 'off') refreshTr() }
        $('#tr-from').onchange = ch; $('#tr-to').onchange = ch
        box.querySelectorAll('[data-eng]').forEach(b => b.onclick = () => { S.trEngine = b.dataset.eng; saveSettings(); box.querySelectorAll('[data-eng]').forEach(x => x.classList.toggle('on', x === b)); trCache.clear(); if (trMode !== 'off') refreshTr() })
    })
}
$('#r-tr').onclick = () => { hideChrome(); trSheet() }
$('#tr-set').onclick = trSheet
$('#tr-x').onclick = () => setTr('off')
// in "replace" mode the translation covers the page: taps on its sides turn pages, the middle shows the bars
$('#trpane').addEventListener('click', e => {
    if (trMode !== 'replace' || getSelection().toString() || e.target.closest('#tr-head')) return
    const x = e.clientX / innerWidth
    if (x < .3) turn('left'); else if (x > .7) turn('right'); else toggleChrome()
})
window.app = {
    onPicked(list) { addFiles(list || []) },
    onFolder(uri) {
        if (!folders.includes(uri)) { folders.push(uri); LS.set('folders', folders) }
        toast('جار فحص المجلد…'); A.scanFolder(uri)
    },
    onScan(uri, list, error) {
        if (error) return toast('تعذر فحص المجلد: ' + error, 4000)
        const n = addFiles(list || [], { quiet: true })
        if (!n) toast(`فُحص المجلد: ${list?.length ? 'لا كتب جديدة' : 'لا توجد كتب بصيغة مدعومة'}`)
    },
    onScanProgress(dirs, found) { $('#scan-text').textContent = `جار مسح الجهاز: ${dirs} مجلدا، وُجد ${booksWord(found)}` },
    onDeviceScan(list, roots) {
        scanning = false
        $('#scanbar').classList.add('hidden')
        const seen = new Set((list || []).map(f => f.uri))
        let lost = 0
        for (const b of books) {
            if (!b.uri.startsWith('file://') || !(roots || []).some(r => decodeURI(b.uri).startsWith('file://' + r))) continue
            const was = b.missing
            b.missing = !seen.has(b.uri)
            if (b.missing && !was) lost++
        }
        const n = addFiles(list || [], { quiet: true })
        if (!n) { saveBooks(); renderLib(); toast(`انتهى المسح: ${list?.length ? 'لا كتب جديدة' : 'لم يُعثر على كتب'}${lost ? `، و${booksWord(lost)} لم يعد موجودا` : ''}`, 3500) }
    },
    resume() { if (pendingScan && A?.hasAllFiles()) { pendingScan = false; startScan(true) } },
    onTextPicked(text) { restoreBackup(text) },
    onSaved(ok) { toast(ok ? 'حُفظ الملف' : 'تعذر حفظ الملف') },
    openExternal(f) {
        if (!f?.uri) return
        addFiles([f], { quiet: true })
        const b = books.find(b => b.id === hid(f.uri)) || books.find(b => b.name === f.name && b.size === f.size)
        if (b) { if (view) closeReader(); openBook(b) }
    },
    key(dir) { if (view && S.vol) { hideChrome(); step(dir === 'next') } },
    back() {
        if (!$('#modal').classList.contains('hidden')) { closeModal(); return true }
        if (!$('#selbar').classList.contains('hidden')) { selCtx?.doc.getSelection()?.removeAllRanges(); hideSel(); return true }
        if (view && anyOpen()) { closeSheets(); hideChrome(); return true }
        if (view) { closeReader(); return true }
        if (homePage === 'world' && worldOpen) { worldOpen = null; renderShelf(); return true }
        if (homePage === 'world') { goHome('library'); return true }
        return false
    },
    pause() { saveBooks() },
    lux(v) { onLux(+v) },
    onTranslated(id, ok, text, engine) { const w = trWait.get(id); if (!w) return; trWait.delete(id); if (ok) trUsed = engine || ''; ok ? w.res(text) : w.rej(new Error(text)) },
}
window.addEventListener('pagehide', saveBooks)
window.addEventListener('error', e => console.error(e.error || e.message))
window.addEventListener('unhandledrejection', e => console.error(e.reason))

// ---------- start ----------
autoNightTick()
applyTheme()
renderLib()
const pending = A?.ready?.()
if (pending) { try { window.app.openExternal(JSON.parse(pending)) } catch {} }
else if (S.openLast) {
    const last = books.filter(b => b.opened && !b.missing).sort((a, b) => b.opened - a.opened)[0]
    if (last) openBook(last)
}
if (S.autoScan && A?.hasAllFiles?.()) startScan(false)
metaQueue()
