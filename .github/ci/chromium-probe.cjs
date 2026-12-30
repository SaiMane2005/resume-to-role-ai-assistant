const assert = require("node:assert/strict")
const { readFile } = require("node:fs/promises")
const { PDFParse } = require("pdf-parse")
const puppeteer = require("puppeteer")

async function processStatus(pid) {
    const file = await readFile(`/proc/${pid}/status`, "utf8")
    return Object.fromEntries(file.split("\n").filter(line => line.includes(":")).map(line => {
        const separator = line.indexOf(":")
        return [line.slice(0, separator), line.slice(separator + 1).trim()]
    }))
}

async function verifyChromium() {
    assert.notEqual(process.getuid(), 0)
    const container = await processStatus("self")
    assert.equal(container.NoNewPrivs, "1")

    const browser = await puppeteer.launch({ handleSIGINT: false, handleSIGTERM: false, timeout: 25000 })
    try {
        const page = await browser.newPage()
        await page.setContent("<h1>Sandboxed PDF fixture</h1>", { waitUntil: "networkidle0" })
        const pdf = await page.pdf({ format: "A4" })
        const parser = new PDFParse({ data: pdf })
        try {
            assert.match((await parser.getText()).text, /Sandboxed PDF fixture/)
        } finally {
            await parser.destroy()
        }

        const session = await browser.target().createCDPSession()
        const { processInfo } = await session.send("SystemInfo.getProcessInfo")
        const renderer = processInfo.find(process => process.type === "renderer")
        assert.ok(renderer, "Expected a Chromium renderer.")
        const isolated = await processStatus(renderer.id)
        assert.equal(isolated.Seccomp, "2")
        assert.ok(Number(isolated.Seccomp_filters) > Number(container.Seccomp_filters),
            "Expected a Chromium renderer filter in addition to the container seccomp filter.")
        assert.ok(isolated.NSpid.split(/\s+/).length > container.NSpid.split(/\s+/).length,
            "Expected the Chromium renderer to run inside a nested PID namespace.")
        console.log("Non-root Chromium generated a readable PDF with renderer seccomp and PID isolation enabled.")
    } finally {
        await browser.close()
    }
}

verifyChromium().catch(error => {
    console.error(error)
    process.exitCode = 1
})
