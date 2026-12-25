const pdfjsPath = path => new URL(`vendor/pdfjs/${path}`, import.meta.url).toString()

import './vendor/pdfjs/pdf.mjs'
const pdfjsLib = globalThis.pdfjsLib
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsPath('pdf.worker.mjs')

const fetchText = async url => await (await fetch(url)).text()

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/text_layer_builder.css
const textLayerBuilderCSS = await fetchText(pdfjsPath('text_layer_builder.css'))

// https://raw.githubusercontent.com/mozilla/pdf.js/refs/tags/v5.5.207/web/annotation_layer_builder.css
const annotationLayerBuilderCSS = await fetchText(pdfjsPath('annotation_layer_builder.css'))

// Page images are painted once, recoloured once (theme LUT from the app: ink -> theme text, paper -> theme
// background, contrast and e-paper grey levels baked in) and the neighbours are painted ahead, so a page turn
// only swaps a ready canvas. Nothing is filtered live on screen.
const caches = new WeakMap()
const lookKey = () => globalThis.__pdfLook?.key || ''
function recolor(ctx, w, h, L) {
    const img = ctx.getImageData(0, 0, w, h), d = img.data, n = d.length, r = L.r, g = L.g, b = L.b
    if (L.gray) for (let i = 0; i < n; i += 4) { const y = (d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19) >> 8; d[i] = r[y]; d[i + 1] = g[y]; d[i + 2] = b[y] }
    else for (let i = 0; i < n; i += 4) { d[i] = r[d[i]]; d[i + 1] = g[d[i + 1]]; d[i + 2] = b[d[i + 2]] }
    ctx.putImageData(img, 0, 0)
}
async function paint(page, scale) {
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = viewport.width; canvas.height = viewport.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    await page.render({ canvasContext: ctx, viewport }).promise
    const L = globalThis.__pdfLook
    if (L) recolor(ctx, canvas.width, canvas.height, L)
    return canvas
}
function canvasFor(pdf, page, scale) {
    let c = caches.get(pdf); if (!c) caches.set(pdf, c = new Map())
    const key = `${page.pageNumber}@${scale.toFixed(4)}@${lookKey()}`
    let p = c.get(key)
    if (!p) { p = paint(page, scale); c.set(key, p); while (c.size > 3) c.delete(c.keys().next().value) }
    return { key, p, c }
}
function ahead(pdf, n, scale) {
    if (!pdf || n < 1 || n > pdf.numPages) return
    pdf.getPage(n).then(pg => canvasFor(pdf, pg, scale).p.catch(() => {})).catch(() => {})
}
const render = async (page, doc, zoom, pdf) => {
    if (!doc) return  // the page was closed before this render started
    // every zoom renders again: clear the old text and link layers so they don't pile up
    for (const sel of ['.textLayer', '.annotationLayer']) { const el = doc.querySelector(sel); if (el) el.textContent = '' }
    const scale = zoom * devicePixelRatio
    doc.documentElement.style.transform = `scale(${1 / devicePixelRatio})`
    doc.documentElement.style.transformOrigin = 'top left'
    doc.documentElement.style.setProperty('--scale-factor', scale)
    const viewport = page.getViewport({ scale })

    // the canvas must be in the `PDFDocument`'s `ownerDocument`
    // (`globalThis.document` by default); that's where the fonts are loaded
    let canvas
    if (pdf) { const { key, p, c } = canvasFor(pdf, page, scale); canvas = await p; c.delete(key) }
    else canvas = await paint(page, scale)
    if (!doc.defaultView) return  // page left while painting
    { const box = doc.querySelector('#canvas'); box.textContent = ''; box.append(doc.adoptNode(canvas)) }
    globalThis.__lastPaint = performance.now()
    const turnDir = globalThis.__pdfDir ?? 1
    setTimeout(() => { ahead(pdf, page.pageNumber + turnDir, scale); ahead(pdf, page.pageNumber - turnDir, scale) }, 30)

    const container = doc.querySelector('.textLayer')
    const textLayer = new pdfjsLib.TextLayer({
        textContentSource: await page.streamTextContent(),
        container, viewport,
    })
    await textLayer.render()

    // hide "offscreen" canvases appended to docuemnt when rendering text layer
    // https://github.com/mozilla/pdf.js/blob/642b9a5ae67ef642b9a8808fd9efd447e8c350e2/web/pdf_viewer.css#L51-L58
    for (const canvas of document.querySelectorAll('.hiddenCanvasElement'))
        Object.assign(canvas.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            width: '0',
            height: '0',
            display: 'none',
        })

    // fix text selection
    // https://github.com/mozilla/pdf.js/blob/642b9a5ae67ef642b9a8808fd9efd447e8c350e2/web/text_layer_builder.js#L105-L107
    const endOfContent = document.createElement('div')
    endOfContent.className = 'endOfContent'
    container.append(endOfContent)
    // TODO: this only works in Firefox; see https://github.com/mozilla/pdf.js/pull/17923
    container.onpointerdown = () => container.classList.add('selecting')
    container.onpointerup = () => container.classList.remove('selecting')

    const div = doc.querySelector('.annotationLayer')
    const linkService = {
        goToDestination: () => {},
        getDestinationHash: dest => JSON.stringify(dest),
        addLinkAttributes: (link, url) => link.href = url,
    }
    await new pdfjsLib.AnnotationLayer({ page, viewport, div, linkService })
        .render({ annotations: await page.getAnnotations() })
}

const renderPage = async (page, getImageBlob, pdf) => {
    const viewport = page.getViewport({ scale: 1 })
    if (getImageBlob) {
        const canvas = document.createElement('canvas')
        canvas.height = viewport.height
        canvas.width = viewport.width
        const canvasContext = canvas.getContext('2d')
        await page.render({ canvasContext, viewport }).promise
        return new Promise(resolve => canvas.toBlob(resolve))
    }
    const src = URL.createObjectURL(new Blob([`
        <!DOCTYPE html>
        <html lang="en">
        <meta charset="utf-8">
        <meta name="viewport" content="width=${viewport.width}, height=${viewport.height}">
        <style>
        html, body {
            margin: 0;
            padding: 0;
        }
        /*
        https://github.com/mozilla/pdf.js/commit/bd05b255fabfc313b194bfe9a17ccded4d90fb5a
        */
        :root {
          --user-unit: 1;
          --total-scale-factor: calc(var(--scale-factor) * var(--user-unit));
          --scale-round-x: 1px;
          --scale-round-y: 1px;
        }
        ${textLayerBuilderCSS}
        ${annotationLayerBuilderCSS}
        </style>
        <div id="canvas"></div>
        <div class="textLayer"></div>
        <div class="annotationLayer"></div>
    `], { type: 'text/html' }))
    const onZoom = ({ doc, scale }) => render(page, doc, scale, pdf)
    return { src, onZoom }
}

const makeTOCItem = item => ({
    label: item.title,
    href: JSON.stringify(item.dest),
    subitems: item.items.length ? item.items.map(makeTOCItem) : null,
})

export const makePDF = async file => {
    const transport = new pdfjsLib.PDFDataRangeTransport(file.size, [])
    transport.requestDataRange = (begin, end) => {
        file.slice(begin, end).arrayBuffer().then(chunk => {
            transport.onDataRange(begin, chunk)
        })
    }
    const pdf = await pdfjsLib.getDocument({
        range: transport,
        cMapUrl: pdfjsPath('cmaps/'),
        standardFontDataUrl: pdfjsPath('standard_fonts/'),
        isEvalSupported: false,
    }).promise

    const book = { rendition: { layout: 'pre-paginated' } }

    const { metadata, info } = await pdf.getMetadata() ?? {}
    // TODO: for better results, parse `metadata.getRaw()`
    book.metadata = {
        title: metadata?.get('dc:title') ?? info?.Title,
        author: metadata?.get('dc:creator') ?? info?.Author,
        contributor: metadata?.get('dc:contributor'),
        description: metadata?.get('dc:description') ?? info?.Subject,
        language: metadata?.get('dc:language'),
        publisher: metadata?.get('dc:publisher'),
        subject: metadata?.get('dc:subject'),
        identifier: metadata?.get('dc:identifier'),
        source: metadata?.get('dc:source'),
        rights: metadata?.get('dc:rights'),
    }

    const outline = await pdf.getOutline()
    book.toc = outline?.map(makeTOCItem)

    const cache = new Map()
    book.sections = Array.from({ length: pdf.numPages }).map((_, i) => ({
        id: i,
        load: async () => {
            const cached = cache.get(i)
            if (cached) return cached
            const url = await renderPage(await pdf.getPage(i + 1), false, pdf)
            cache.set(i, url)
            return url
        },
        size: 1000,
    }))
    book.isExternal = uri => /^\w+:/i.test(uri)
    // many Arabic PDFs carry outline entries whose destination is missing, a raw page
    // number, or a web link: none of them may stop the book from opening
    const destIndex = async href => {
        try {
            const parsed = JSON.parse(href)
            const dest = typeof parsed === 'string' ? await pdf.getDestination(parsed) : parsed
            if (!Array.isArray(dest) || dest[0] == null) return null
            if (typeof dest[0] === 'number') return dest[0]
            return await pdf.getPageIndex(dest[0])
        } catch { return null }
    }
    book.resolveHref = async href => {
        const index = await destIndex(href)
        return index == null ? null : { index }
    }
    book.splitTOCHref = async href => [await destIndex(href), null]
    book.getTOCFragment = doc => doc.documentElement
    book.getCover = async () => renderPage(await pdf.getPage(1), true)
    book.destroy = () => pdf.destroy()
    book.pdf = pdf
    return book
}
