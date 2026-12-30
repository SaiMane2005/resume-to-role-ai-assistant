const http = require("node:http")
const puppeteer = require("puppeteer")

const maxHtmlBytes = 512 * 1024
const maxPdfBytes = 8 * 1024 * 1024
const socketPath = "/app/renderer-ipc/pdf.sock"

async function renderPdf(html) {
    if (Buffer.byteLength(html) > maxHtmlBytes) throw new Error("Render input exceeds the size limit.")
    const browser = await puppeteer.launch({
        pipe: true, timeout: 10000, handleSIGINT: false, handleSIGTERM: false,
        args: ["--proxy-server=http://127.0.0.1:1", "--proxy-bypass-list=<-loopback>"]
    })
    try {
        const page = await browser.newPage()
        await page.setJavaScriptEnabled(false)
        await page.setRequestInterception(true)
        page.on("request", request => {
            const url = request.url()
            const decision = url === "about:blank" || url.startsWith("data:") ? request.continue() : request.abort()
            void decision.catch(() => {})
        })
        const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; base-uri \'none\'; form-action \'none\'">'
        await page.setContent("<!doctype html>" + csp + html.replace(/^\s*<!doctype[^>]*>/i, ""), {
            waitUntil: "load", timeout: 10000
        })
        const pdf = await page.pdf({
            format: "A4", timeout: 10000,
            margin: { top: "20mm", bottom: "20mm", left: "15mm", right: "15mm" }
        })
        if (pdf.byteLength > maxPdfBytes) throw new Error("Render output exceeds the size limit.")
        return pdf
    } finally {
        await browser.close()
    }
}

function requestPdf(socketPath, html) {
    if (Buffer.byteLength(html) > maxHtmlBytes) throw new Error("Render input exceeds the size limit.")
    return new Promise((resolve, reject) => {
        const request = http.request({
            socketPath, path: "/render", method: "POST", signal: AbortSignal.timeout(35000),
            headers: { "content-type": "text/html", "content-length": Buffer.byteLength(html) }
        }, response => {
            if (response.statusCode !== 200 || response.headers["content-type"] !== "application/pdf") {
                response.resume()
                reject(new Error("PDF worker refused the request."))
                return
            }
            const chunks = []
            let size = 0
            response.on("data", chunk => {
                size += chunk.length
                if (size > maxPdfBytes) response.destroy(new Error("Render output exceeds the size limit."))
                else chunks.push(chunk)
            })
            response.on("error", reject)
            response.on("end", () => resolve(Buffer.concat(chunks)))
        })
        request.on("error", reject)
        request.end(html)
    })
}

module.exports = { maxHtmlBytes, renderPdf, requestPdf, socketPath }
