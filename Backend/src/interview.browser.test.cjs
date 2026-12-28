const assert = require("node:assert/strict")
const { once } = require("node:events")
const { join } = require("node:path")
const { test } = require("node:test")
const express = require("express")
const puppeteer = require("puppeteer")

test("keeps the form on failure, then opens and reloads a saved report", { timeout: 30000 }, async t => {
    const frontend = express()
    const dist = join(__dirname, "../../Frontend/dist")
    frontend.use(express.static(dist))
    frontend.get("/interview/:id", (_req, res) => res.sendFile(join(dist, "index.html")))
    const server = frontend.listen(0, "127.0.0.1")
    t.after(() => new Promise(resolve => server.close(resolve)))
    await once(server, "listening")
    const origin = "http://127.0.0.1:" + server.address().port

    const browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || undefined,
        headless: true
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const pageErrors = []
    page.on("pageerror", error => pageErrors.push(error.message))

    const report = {
        _id: "abc123",
        title: "Frontend Engineer",
        matchScore: 80,
        technicalQuestions: [{ question: "How do hooks work?", answer: "Explain state", intention: "Assess React" }],
        behavioralQuestions: [],
        skillGaps: [],
        preparationPlan: []
    }
    const apiOrigin = "http://localhost:3000"
    let generated = 0
    let detailGets = 0
    let resumeSent = false
    let releaseFirstResponse
    const firstRequest = new Promise(resolve => { releaseFirstResponse = resolve })
    let signedIn = true
    await page.setRequestInterception(true)
    page.on("request", async request => {
        const url = new URL(request.url())
        if (url.origin !== apiOrigin) {
            if (url.origin === origin) return request.continue()
            return request.abort()
        }
        const headers = {
            "access-control-allow-origin": origin,
            "access-control-allow-credentials": "true"
        }
        const respond = (status, body) => request.respond({
            status, headers, contentType: "application/json", body: JSON.stringify(body)
        })
        if (request.method() === "OPTIONS") {
            return request.respond({
                status: 204,
                headers: { ...headers, "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" }
            })
        }
        if (url.pathname === "/api/auth/get-me") {
            return signedIn
                ? respond(200, { user: { id: "test-user" } })
                : respond(401, { code: "SESSION_EXPIRED", message: "Your session has expired. Please sign in again." })
        }
        if (url.pathname === "/api/interview/" && request.method() === "POST") {
            generated += 1
            const form = await request.fetchPostData()
            resumeSent = form.includes('name="resume"; filename="resume.pdf"') && form.includes("Build React apps")
            if (generated === 1) {
                releaseFirstResponse(() => respond(502, { message: "Gemini returned an incomplete or invalid result. Please try again." }))
                return
            }
            if (generated === 2) return respond(201, null)
            return respond(201, { interviewReport: report })
        }
        if (url.pathname === "/api/interview/") return respond(200, { interviewReports: [] })
        if (url.pathname === "/api/interview/report/abc123") {
            detailGets += 1
            return respond(200, { interviewReport: report })
        }
        return respond(404, { message: "Interview report not found." })
    })

    await page.goto(origin, { waitUntil: "networkidle0" })
    await page.type(".panel--left textarea", "Build React apps")
    await page.$eval("#resume", input => {
        const transfer = new DataTransfer()
        transfer.items.add(new File(["mock PDF"], "resume.pdf", { type: "application/pdf" }))
        input.files = transfer.files
    })
    const button = ".generate-btn"
    await page.click(button)
    await page.waitForSelector(button + ":disabled")
    const respondToFirstRequest = await firstRequest
    await respondToFirstRequest()
    await page.waitForFunction(() => document.querySelector(".report-error")?.textContent.includes("Gemini returned"))
    assert.equal(new URL(page.url()).pathname, "/")
    assert.equal(await page.$eval(".panel--left textarea", input => input.value), "Build React apps")
    assert.equal(await page.$eval("#resume", input => input.files[0]?.name), "resume.pdf")
    assert.equal(await page.$eval(button, element => element.disabled), false)
    assert.equal(resumeSent, true)

    await page.click(button)
    await page.waitForFunction(() => document.querySelector(".report-error")?.textContent.includes("incomplete interview report"))
    assert.equal(new URL(page.url()).pathname, "/")
    await page.click(button)
    await page.waitForSelector(".q-card")
    assert.equal(new URL(page.url()).pathname, "/interview/abc123")
    assert.equal(detailGets, 1)
    await page.reload({ waitUntil: "networkidle0" })
    await page.waitForSelector(".q-card")
    assert.equal(detailGets, 2)

    await page.goto(origin + "/interview/missing", { waitUntil: "networkidle0" })
    await page.waitForFunction(() => document.querySelector("[role=alert]")?.textContent.includes("Interview report not found."))
    signedIn = false
    await page.goto(origin, { waitUntil: "networkidle0" })
    await page.waitForFunction(() => document.querySelector("[role=alert]")?.textContent.includes("Your session has expired"))
    assert.equal(new URL(page.url()).pathname, "/login")
    assert.deepEqual(pageErrors, [])
})
