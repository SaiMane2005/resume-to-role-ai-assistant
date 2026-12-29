import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"

const origin = "http://frontend:8080"
const get = path => fetch(origin + path, { signal: AbortSignal.timeout(5000) })
const mode = process.argv[2]

if (mode === "offline") {
    const page = await get("/")
    assert.equal(page.status, 200)
    const html = await page.text()
    assert.match(html, /id="root"/)
    assert.equal(await (await get("/interview/ci-probe")).text(), html)
    const scriptPath = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
    assert.ok(scriptPath, "The React build must reference a JavaScript bundle.")
    const script = await get(scriptPath)
    assert.equal(script.status, 200)
    assert.match(script.headers.get("content-type"), /javascript/)
    await script.arrayBuffer()

    const health = await get("/health")
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { status: "ok" })

    const ready = await get("/ready")
    assert.equal(ready.status, 503)
    assert.deepEqual(await ready.json(), { status: "unavailable" })

    const auth = await get("/api/auth/get-me")
    assert.equal(auth.status, 401)
    assert.equal((await auth.json()).code, "SIGN_IN_REQUIRED")
    console.log("Frontend, SPA fallback, liveness, disconnected readiness and the API proxy passed.")
} else {
    assert.equal(mode, "online")
    for (let attempt = 0; attempt < 45; attempt++) {
        const ready = await get("/ready")
        const body = await ready.json()
        if (ready.status === 200) {
            assert.deepEqual(body, { status: "ready" })
            console.log("Connected readiness passed with disposable MongoDB.")
            process.exit(0)
        }
        assert.equal(ready.status, 503)
        await delay(1000)
    }
    throw new Error("MongoDB readiness did not reach 200.")
}
