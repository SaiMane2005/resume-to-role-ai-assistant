const assert = require("node:assert/strict")
const { once } = require("node:events")
const { before, after, beforeEach, mock, test } = require("node:test")
const jwt = require("jsonwebtoken")
const mongoose = require("mongoose")
const blacklist = require("./models/blacklist.model")
const Report = require("./models/interviewReport.model")

mock.method(require("dotenv"), "config", () => ({}))
const pdfRequest = mock.method(require("./services/pdf-renderer"), "requestPdf", async () =>
    Buffer.from(makePdf("Synthetic resume"))
)
const { readConfig } = require("./config/env")
const createApp = require("./app")
const jwtSecret = "mock-signing-key"
const app = createApp(readConfig({
    NODE_ENV: "test",
    MONGO_URI: "mongodb://unused.test",
    JWT_SECRET: jwtSecret,
    GOOGLE_GENAI_API_KEY: "mock-gemini-key"
}))
const userId = new mongoose.Types.ObjectId().toString()
const reportId = new mongoose.Types.ObjectId().toString()
const session = jwt.sign({ id: userId }, jwtSecret)
const validReport = {
    title: "Frontend Engineer",
    matchScore: 80,
    technicalQuestions: [{ question: "How do hooks work?", intention: "Assess React skills", answer: "Describe a custom hook" }],
    behavioralQuestions: [],
    skillGaps: [{ skill: "Testing", severity: "low" }],
    preparationPlan: [{ day: 1, focus: "React", tasks: ["Review hooks"] }]
}

const realFetch = globalThis.fetch
let server
let origin
let geminiRequests
let geminiStatus
let geminiText
let geminiContinuation
let stored
let failSave
let blacklistCheck

before(async () => {
    server = app.listen(0, "127.0.0.1")
    await once(server, "listening")
    origin = "http://127.0.0.1:" + server.address().port

    mock.method(blacklist, "findOne", async () => {
        blacklistCheck += 1
        return null
    })
    mock.method(Report, "create", async data => {
        if (failSave) throw new Error("mock driver detail")
        const report = new Report({ ...data, _id: reportId })
        await report.validate()
        stored = report
        return report
    })
    mock.method(Report, "findOne", async filter => {
        return stored?.id === filter._id && stored.user.toString() === filter.user ? stored : null
    })
    mock.method(globalThis, "fetch", async (url, options) => {
        const endpoint = new URL(url)
        assert.equal(endpoint.origin, "https://generativelanguage.googleapis.com")
        assert.equal(endpoint.pathname, "/v1beta/models/gemini-3-flash-preview:generateContent")
        geminiRequests.push(JSON.parse(options.body))
        const continuation = geminiContinuation && geminiRequests.length === 1
            ? { finishReason: "CONTINUATION", continuationToken: "fixture-continuation-token" }
            : {}
        const body = geminiStatus === 200
            ? { candidates: [{
                content: { role: "model", parts: geminiText === undefined ? [] : [{ text: geminiText }] },
                ...continuation
            }] }
            : { error: { code: geminiStatus, message: "private provider detail" } }
        return Response.json(body, { status: geminiStatus })
    })
})

after(async () => {
    mock.restoreAll()
    if (server?.listening) await new Promise(resolve => server.close(resolve))
})

beforeEach(() => {
    geminiRequests = []
    geminiStatus = 200
    geminiText = JSON.stringify(validReport)
    geminiContinuation = false
    stored = undefined
    failSave = false
    blacklistCheck = 0
})

function makePdf(text) {
    const stream = text ? `BT /F1 12 Tf 30 100 Td (${text}) Tj ET` : ""
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    ]
    let pdf = "%PDF-1.4\n"
    const offsets = objects.map((object, index) => {
        const offset = pdf.length
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
        return offset
    })
    const start = pdf.length
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`
    pdf += `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${start}\n%%EOF\n`
    return pdf
}

function submit({ file, fileName = "resume.pdf", job = "Build React apps", profile = "", token = session } = {}) {
    const body = new FormData()
    body.append("jobDescription", job)
    body.append("selfDescription", profile)
    if (file !== undefined) body.append("resume", new Blob([file]), fileName)
    return realFetch(origin + "/api/interview/", { method: "POST", headers: { cookie: "token=" + token }, body })
}

async function expectError(response, status, code) {
    assert.equal(response.status, status)
    const body = await response.json()
    assert.equal(body.code, code)
    assert.ok(body.message)
    assert.doesNotMatch(body.message, /private provider detail|mock driver detail/)
}

test("extracts PDF text, sends the full Gemini schema, saves the report, and fetches it by owner", async () => {
    const response = await submit({ file: makePdf("React developer") })
    assert.equal(response.status, 201)
    const { interviewReport } = await response.json()
    assert.equal(interviewReport._id, reportId)
    assert.equal(stored.user.toString(), userId)
    assert.match(stored.resume, /React developer/)
    assert.equal(stored.jobDescription, "Build React apps")
    assert.equal(geminiRequests.length, 1)
    assert.match(geminiRequests[0].contents[0].parts[0].text, /React developer/)
    const { responseMimeType, responseJsonSchema: schema } = geminiRequests[0].generationConfig
    assert.equal(responseMimeType, "application/json")
    assert.deepEqual(schema.required.sort(), Object.keys(validReport).sort())
    assert.equal(schema.properties.matchScore.maximum, 100)
    assert.equal(schema.properties.technicalQuestions.items.properties.question.type, "string")
    const reportUrl = origin + "/api/interview/report/" + reportId
    const saved = await realFetch(reportUrl, { headers: { cookie: "token=" + session } })
    assert.equal((await saved.json()).interviewReport.title, validReport.title)
    const otherUser = jwt.sign({ id: new mongoose.Types.ObjectId().toString() }, jwtSecret)
    const denied = await realFetch(reportUrl, { headers: { cookie: "token=" + otherUser } })
    assert.equal(denied.status, 404)
})

test("generates a report using only a self-description", async () => {
    const response = await submit({ profile: "I build React apps." })
    assert.equal(response.status, 201)
    assert.equal(stored.resume, "")
    assert.equal(stored.selfDescription, "I build React apps.")
})

test("pins the beta endpoint and rejects partial JSON without requesting a continuation", async t => {
    const previous = process.env.GOOGLE_GENAI_API_VERSION
    t.after(() => {
        if (previous === undefined) delete process.env.GOOGLE_GENAI_API_VERSION
        else process.env.GOOGLE_GENAI_API_VERSION = previous
    })
    process.env.GOOGLE_GENAI_API_VERSION = "v1"
    geminiContinuation = true
    geminiText = '{"title":'

    await expectError(await submit({ profile: "I build React apps." }), 502, "INVALID_AI_RESPONSE")
    assert.equal(geminiRequests.length, 1)
    assert.equal(stored, undefined)
})

test("generates a resume PDF from validated Gemini HTML in a single request", async t => {
    const previous = process.env.PDF_RENDER_SOCKET
    t.after(() => {
        if (previous === undefined) delete process.env.PDF_RENDER_SOCKET
        else process.env.PDF_RENDER_SOCKET = previous
    })
    process.env.PDF_RENDER_SOCKET = "fixture-renderer.sock"
    assert.equal((await submit({ profile: "I build React apps." })).status, 201)
    geminiRequests.length = 0
    geminiContinuation = true
    const html = "<h1>Synthetic resume</h1>"
    geminiText = JSON.stringify({ html })

    const response = await realFetch(origin + "/api/interview/resume/pdf/" + reportId, {
        method: "POST",
        headers: { cookie: "token=" + session }
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-type"), "application/pdf")
    assert.equal(response.headers.get("content-disposition"), `attachment; filename=resume_${reportId}.pdf`)
    assert.equal(Buffer.from(await response.arrayBuffer()).toString(), makePdf("Synthetic resume"))
    assert.equal(geminiRequests.length, 1)
    assert.deepEqual(geminiRequests[0].generationConfig.responseJsonSchema.required, ["html"])
    assert.equal(geminiRequests[0].generationConfig.responseMimeType, "application/json")
    assert.deepEqual(pdfRequest.mock.calls.map(call => call.arguments), [["fixture-renderer.sock", html]])
})

test("rejects a cookie signed before secret rotation without querying MongoDB", async () => {
    const token = jwt.sign({ id: userId }, "mock-retired-key")
    const response = await submit({ profile: "I build React apps.", token })
    await expectError(response, 401, "SESSION_EXPIRED")
    assert.match(response.headers.get("set-cookie"), /^token=;/)
    assert.equal(blacklistCheck, 0)
    assert.equal(geminiRequests.length, 0)
})

test("rejects missing fields and invalid, empty, unsupported, or oversized uploads", async () => {
    await expectError(await submit({ job: " " }), 400, "MISSING_JOB_DESCRIPTION")
    await expectError(await submit(), 400, "MISSING_PROFILE")
    await expectError(await submit({ file: makePdf("Text"), fileName: "resume.docx" }), 415, "INVALID_RESUME_TYPE")
    await expectError(await submit({ file: "" }), 422, "UNREADABLE_RESUME")
    await expectError(await submit({ file: makePdf("") }), 422, "EMPTY_RESUME")
    await expectError(await submit({ file: Buffer.alloc(3 * 1024 * 1024 + 1) }), 413, "RESUME_TOO_LARGE")
    const malformed = await realFetch(origin + "/api/interview/", {
        method: "POST",
        headers: { cookie: "token=" + session, "content-type": "multipart/form-data" },
        body: "missing multipart boundary"
    })
    await expectError(malformed, 400, "INVALID_UPLOAD")
    assert.equal(geminiRequests.length, 0)
})

test("rejects empty, malformed, or out-of-range Gemini results before storage", async () => {
    for (const text of [undefined, "invalid JSON", "null", '{"title":"Incomplete"}', JSON.stringify({ ...validReport, matchScore: 101 })]) {
        geminiText = text
        await expectError(await submit({ profile: "I build React apps." }), 502, "INVALID_AI_RESPONSE")
        assert.equal(stored, undefined)
    }
})

test("returns safe messages for Gemini access, quota, and database write errors", async () => {
    geminiStatus = 403
    await expectError(await submit({ profile: "I build React apps." }), 502, "AI_REQUEST_REJECTED")
    geminiStatus = 429
    await expectError(await submit({ profile: "I build React apps." }), 503, "AI_RATE_LIMITED")
    geminiStatus = 200
    failSave = true
    await expectError(await submit({ profile: "I build React apps." }), 503, "REPORT_SAVE_FAILED")
    assert.equal(stored, undefined)
})
