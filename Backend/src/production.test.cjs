const assert = require("node:assert/strict")
const { spawnSync } = require("node:child_process")
const { once } = require("node:events")
const { join } = require("node:path")
const { mock, test } = require("node:test")
const mongoose = require("mongoose")
const users = require("./models/user.model")
const blacklist = require("./models/blacklist.model")

mock.method(require("dotenv"), "config", () => ({}))
const { readConfig } = require("./config/env")
const createApp = require("./app")
const { startServer } = require("./server")

const testEnv = {
    NODE_ENV: "development",
    MONGO_URI: "mongodb://unused.test",
    JWT_SECRET: "test-only-signing-value",
    GOOGLE_GENAI_API_KEY: "test-only-ai-value"
}

function mockDatabaseState(t, getState) {
    Object.defineProperty(mongoose.connection, "readyState", { configurable: true, get: getState })
    t.after(() => { delete mongoose.connection.readyState })
}

async function serve(t, app) {
    const server = app.listen(0, "127.0.0.1")
    t.after(() => new Promise(resolve => server.close(resolve)))
    await once(server, "listening")
    return `http://127.0.0.1:${server.address().port}`
}

test("health stays available without MongoDB or a configured AI service", async t => {
    let databaseChecks = 0
    mockDatabaseState(t, () => {
        databaseChecks += 1
        return 0
    })
    const origin = await serve(t, createApp(readConfig({ ...testEnv, GOOGLE_GENAI_API_KEY: "" })))
    const response = await fetch(origin + "/health")
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("cache-control"), "no-store")
    assert.deepEqual(await response.json(), { status: "ok" })
    assert.equal(databaseChecks, 0)
})

test("readiness returns 200 with a connected MongoDB", async t => {
    mockDatabaseState(t, () => 1)
    const origin = await serve(t, createApp(readConfig(testEnv)))
    const response = await fetch(origin + "/ready")
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { status: "ready" })
})

test("readiness returns 503 when MongoDB is disconnected or shutdown has started", async t => {
    let connected = false
    mockDatabaseState(t, () => connected ? 1 : 0)
    const app = createApp(readConfig(testEnv))
    const origin = await serve(t, app)

    const disconnected = await fetch(origin + "/ready")
    assert.equal(disconnected.status, 503)
    assert.equal(disconnected.headers.get("cache-control"), "no-store")
    assert.deepEqual(await disconnected.json(), { status: "unavailable" })

    connected = true
    app.locals.shuttingDown = true
    const draining = await fetch(origin + "/ready")
    assert.equal(draining.status, 503)
    assert.deepEqual(await draining.json(), { status: "unavailable" })
    assert.equal((await fetch(origin + "/health")).status, 200)
})

test("startup fails with missing required configuration and logs only variable names", () => {
    const child = spawnSync(process.execPath, [
        "--eval", 'require("dotenv").config = () => ({}); require("node:module").runMain()',
        "./src/server.js"
    ], {
        cwd: join(__dirname, ".."),
        encoding: "utf8",
        env: { NODE_ENV: "production", JWT_SECRET: testEnv.JWT_SECRET },
        timeout: 10000
    })
    assert.ifError(child.error)
    assert.equal(child.status, 1)
    assert.equal(child.stdout.trim(), "")
    assert.equal(child.stderr.trim(), "Missing required environment variables: MONGO_URI, GOOGLE_GENAI_API_KEY.")
})

test("configuration rejects invalid ports, wildcard origins, and proxy shortcuts", () => {
    assert.equal(readConfig(testEnv).port, 3000)
    assert.throws(() => readConfig({ ...testEnv, PORT: "65536" }), /PORT must be an integer/)
    assert.throws(() => readConfig({ ...testEnv, CORS_ALLOWED_ORIGINS: "*" }), /exact HTTP or HTTPS origins/)
    for (const proxy of ["true", "1", "0.0.0.0/0"]) {
        assert.throws(() => readConfig({ ...testEnv, TRUST_PROXY: proxy }), /TRUST_PROXY must contain specific IP/)
    }
})

test("CORS grants credentials only to configured origins", async t => {
    const allowed = "https://app.example.test"
    const origin = await serve(t, createApp(readConfig({ ...testEnv, CORS_ALLOWED_ORIGINS: allowed })))
    for (const browserOrigin of [allowed, "https://other.example.test"]) {
        const response = await fetch(origin + "/api/auth/login", {
            method: "OPTIONS",
            headers: { origin: browserOrigin, "access-control-request-method": "POST" }
        })
        assert.equal(response.headers.get("access-control-allow-origin"), browserOrigin === allowed ? allowed : null)
        assert.equal(response.headers.get("access-control-allow-credentials"), browserOrigin === allowed ? "true" : null)
        assert.match(response.headers.get("vary"), /\bOrigin\b/i)
    }
})

for (const mode of ["development", "production"]) {
    test(`${mode} login and registration set the session cookie and logout clears it`, async t => {
        const details = { username: "candidate", email: "candidate@example.test", password: "test-password" }
        let account
        t.mock.method(users, "findOne", async () => account)
        t.mock.method(users, "create", async fields => {
            account = new users(fields)
            return account
        })
        const revoke = t.mock.method(blacklist, "create", async () => {})
        const origin = await serve(t, createApp(readConfig({ ...testEnv, NODE_ENV: mode })))

        function checkCookie(cookie) {
            assert.match(cookie, /^token=/)
            assert.match(cookie, /; Path=\//)
            assert.match(cookie, /; HttpOnly(?:;|$)/)
            assert.match(cookie, /; SameSite=Lax(?:;|$)/)
            assert.equal(/; Secure(?:;|$)/.test(cookie), mode === "production")
        }

        let session
        for (const [action, expected] of [["register", 201], ["login", 200]]) {
            const response = await fetch(origin + "/api/auth/" + action, {
                method: "POST",
                headers: { "content-type": "application/json", "x-forwarded-proto": "https" },
                body: JSON.stringify(details)
            })
            assert.equal(response.status, expected)
            const cookie = response.headers.get("set-cookie")
            checkCookie(cookie)
            assert.equal(Object.hasOwn(await response.json(), "token"), false)
            session = cookie.split(";")[0]
        }

        const get = await fetch(origin + "/api/auth/logout", { headers: { cookie: session } })
        assert.equal(get.status, 404)
        assert.equal(revoke.mock.callCount(), 0)

        const logout = await fetch(origin + "/api/auth/logout", { method: "POST", headers: { cookie: session } })
        assert.equal(logout.status, 200)
        const cleared = logout.headers.get("set-cookie")
        checkCookie(cleared)
        assert.match(cleared, /^token=;/)
        assert.match(cleared, /; Expires=Thu, 01 Jan 1970/)
        assert.deepEqual(revoke.mock.calls[0].arguments, [{ token: session.slice("token=".length) }])
    })
}

test("shutdown drains an active request and closes MongoDB only once", { timeout: 10000 }, async t => {
    const connected = Promise.withResolvers()
    const requestStarted = Promise.withResolvers()
    const releaseRequest = Promise.withResolvers()
    t.mock.method(mongoose, "connect", async () => connected.resolve())
    const disconnect = t.mock.method(mongoose, "disconnect", async () => {})
    t.mock.method(users, "findOne", () => {
        requestStarted.resolve()
        return releaseRequest.promise
    })

    const instance = startServer({ ...readConfig(testEnv), port: 0 })
    t.after(async () => {
        releaseRequest.resolve(null)
        await instance.shutdown()
    })
    await once(instance.server, "listening")
    await connected.promise
    assert.equal(instance.server.address().address, "0.0.0.0")

    const pending = fetch(`http://127.0.0.1:${instance.server.address().port}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", connection: "close" },
        body: JSON.stringify({ email: "candidate@example.test", password: "test-password" }),
        signal: AbortSignal.timeout(5000)
    })
    await requestStarted.promise
    const closing = instance.shutdown()
    assert.equal(instance.shutdown(), closing)
    assert.equal(instance.server.listening, false)
    assert.equal(disconnect.mock.callCount(), 0)

    releaseRequest.resolve(null)
    assert.equal((await pending).status, 400)
    await closing
    assert.equal(disconnect.mock.callCount(), 1)
})

test("shutdown closes requests that exceed the HTTP drain deadline", { timeout: 10000 }, async t => {
    const requestStarted = Promise.withResolvers()
    const releaseRequest = Promise.withResolvers()
    t.mock.method(mongoose, "connect", async () => {})
    const disconnect = t.mock.method(mongoose, "disconnect", async () => {})
    t.mock.method(users, "findOne", () => {
        requestStarted.resolve()
        return releaseRequest.promise
    })

    const instance = startServer({ ...readConfig(testEnv), port: 0, shutdownTimeoutMs: 50 })
    t.after(async () => {
        releaseRequest.resolve(null)
        await instance.shutdown()
    })
    await once(instance.server, "listening")

    const pending = fetch(`http://127.0.0.1:${instance.server.address().port}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "candidate@example.test", password: "test-password" }),
        signal: AbortSignal.timeout(5000)
    })
    const failedRequest = assert.rejects(pending, error => error.cause?.code === "UND_ERR_SOCKET")
    await requestStarted.promise
    await instance.shutdown()
    await failedRequest
    assert.equal(disconnect.mock.callCount(), 1)
})
