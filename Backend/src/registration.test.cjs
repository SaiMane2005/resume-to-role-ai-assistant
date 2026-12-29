const assert = require("node:assert/strict")
const { once } = require("node:events")
const { after, before, beforeEach, mock, test } = require("node:test")
const bcrypt = require("bcrypt")
const jwt = require("jsonwebtoken")
const mongoose = require("mongoose")
const users = require("./models/user.model")
const blacklist = require("./models/blacklist.model")

mock.method(require("dotenv"), "config", () => ({}))
const { readConfig } = require("./config/env")
const createApp = require("./app")
const { startServer } = require("./server")
const testSecret = "registration-test-signing-key"
const testEnv = { NODE_ENV: "test", MONGO_URI: "mongodb://unused.test", JWT_SECRET: testSecret }
const app = createApp(readConfig(testEnv))

const details = {
    username: "sample-user",
    email: "sample@example.test",
    password: "example-password-123"
}
let server
let origin
let savedUser
let duplicateOnInsert
let databaseCalls

before(async () => {
    mock.method(users, "findOne", async filter => {
        databaseCalls += 1
        return savedUser && filter.$or.some(entry =>
            (entry.username && entry.username === savedUser.username)
            || (entry.email && entry.email === savedUser.email))
    })
    mock.method(users, "create", async fields => {
        databaseCalls += 1
        if (duplicateOnInsert) {
            throw new mongoose.mongo.MongoServerError({ code: 11000, message: "E11000 duplicate key error with private driver details" })
        }
        const user = new users(fields)
        await user.validate()
        savedUser = user
        return user
    })
    mock.method(users, "findById", id => ({
        select: async () => savedUser?.id === id ? savedUser : null
    }))
    mock.method(blacklist, "findOne", async () => null)
    server = app.listen(0, "0.0.0.0")
    await once(server, "listening")
    origin = "http://127.0.0.1:" + server.address().port
})

beforeEach(() => {
    savedUser = undefined
    duplicateOnInsert = false
    databaseCalls = 0
})

after(async () => {
    mock.restoreAll()
    if (server?.listening) await new Promise(resolve => server.close(resolve))
})

function register(body = details) {
    return fetch(origin + "/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
    })
}

test("registration hashes the password and issues a session accepted by get-me", async () => {
    const response = await register()
    assert.equal(response.status, 201)
    const body = await response.json()
    const { user } = body
    assert.deepEqual(user, { id: savedUser.id, username: details.username, email: details.email })
    assert.equal(await bcrypt.compare(details.password, savedUser.password), true)
    const cookie = response.headers.get("set-cookie").split(";")[0]
    assert.equal(jwt.verify(cookie.slice("token=".length), testSecret).id, user.id)
    assert.equal(Object.hasOwn(body, "token"), false)
    const me = await fetch(origin + "/api/auth/get-me", { headers: { cookie } })
    assert.equal(me.status, 200)
    assert.deepEqual((await me.json()).user, user)
})

test("registration rejects either an existing username or an existing email", async () => {
    savedUser = new users(details)
    for (const body of [{ ...details, email: "other@example.test" }, { ...details, username: "other" }]) {
        const response = await register(body)
        assert.equal(response.status, 409)
        assert.equal((await response.json()).code, "USER_ALREADY_EXISTS")
    }
    assert.equal(databaseCalls, 2)
})

test("registration handles a duplicate MongoDB insert even after the lookup succeeds", async () => {
    duplicateOnInsert = true
    const response = await register()
    assert.equal(response.status, 409)
    assert.deepEqual(await response.json(), {
        code: "USER_ALREADY_EXISTS",
        message: "That username or email is already in use."
    })
    assert.equal(databaseCalls, 2)
    assert.equal(savedUser, undefined)
})

test("registration stops before storage for invalid input or a missing JWT secret", async () => {
    const invalid = await register({ ...details, password: 42 })
    assert.equal(invalid.status, 400)
    assert.equal((await invalid.json()).code, "INVALID_REGISTRATION")

    assert.throws(() => readConfig({ ...testEnv, JWT_SECRET: "" }), /Missing required environment variables: JWT_SECRET/)
    assert.equal(databaseCalls, 0)
})

test("startup reports an occupied port and exits without claiming to listen", async t => {
    const previousExitCode = process.exitCode
    t.after(() => { process.exitCode = previousExitCode })
    const connect = t.mock.method(mongoose, "connect", async () => mongoose)
    t.mock.method(mongoose, "disconnect", async () => {})
    const logs = t.mock.method(console, "log", () => {})
    const errors = t.mock.method(console, "error", () => {})
    const port = server.address().port
    const instance = startServer(readConfig({ ...testEnv, PORT: String(port) }))
    const [error] = await once(instance.server, "error")
    await instance.shutdown()

    assert.equal(error.code, "EADDRINUSE")
    assert.equal(process.exitCode, 1)
    assert.equal(connect.mock.callCount(), 0)
    assert.equal(logs.mock.callCount(), 0)
    assert.deepEqual(errors.mock.calls.map(call => call.arguments[0]), [
        `Port ${port} is already in use. Stop the existing server before restarting.`
    ])
})
