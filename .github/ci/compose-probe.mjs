import assert from "node:assert/strict"
import { setTimeout as delay } from "node:timers/promises"

const origin = "http://frontend:8080"
const request = (path, options) => fetch(origin + path, { ...options, signal: AbortSignal.timeout(5000) })
const get = path => request(path)
const mode = process.argv[2]

async function checkAuthentication() {
    const user = { username: "compose-smoke", email: "compose-smoke@example.test", password: "ci-fixture-password" }
    const credentials = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(user),
    }
    assert.equal((await request("/api/auth/register", credentials)).status, 201)
    const login = await request("/api/auth/login", credentials)
    assert.equal(login.status, 200)
    const session = login.headers.get("set-cookie")
    assert.ok(session?.includes("HttpOnly") && session.includes("SameSite=Lax"),
        "Expected the session cookie to pass through Nginx.")
    if (process.argv[3] === "secure") assert.ok(session.includes("; Secure"), "Expected a Secure session cookie.")
    const headers = { cookie: session.split(";")[0] }
    const me = await request("/api/auth/get-me", { headers })
    assert.equal(me.status, 200)
    assert.equal((await me.json()).user.email, user.email)
    const logout = await request("/api/auth/logout", { method: "POST", headers })
    assert.equal(logout.status, 200)
    assert.ok(logout.headers.get("set-cookie")?.startsWith("token=;"), "Expected logout to clear the cookie.")
    assert.equal((await request("/api/auth/get-me", { headers })).status, 401)
    console.log("Registration, login, cookie authentication and logout passed through Nginx.")
}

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
            await checkAuthentication()
            process.exit(0)
        }
        assert.equal(ready.status, 503)
        await delay(1000)
    }
    throw new Error("MongoDB readiness did not reach 200.")
}
