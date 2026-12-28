const assert = require("node:assert/strict")
const { once } = require("node:events")
const { after, before, beforeEach, mock, test } = require("node:test")
const bcrypt = require("bcrypt")
const jwt = require("jsonwebtoken")
const mongoose = require("mongoose")
const users = require("./models/user.model")
const blacklist = require("./models/blacklist.model")

mock.method(require("dotenv"), "config", () => ({}))
const testSecret = "registration-test-signing-key"
process.env.JWT_SECRET = testSecret
const app = require("./app")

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
    server = app.listen(0, "127.0.0.1")
    await once(server, "listening")
    origin = "http://127.0.0.1:" + server.address().port
})

beforeEach(() => {
    process.env.JWT_SECRET = testSecret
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
    const { user, token } = await response.json()
    assert.deepEqual(user, { id: savedUser.id, username: details.username, email: details.email })
    assert.equal(await bcrypt.compare(details.password, savedUser.password), true)
    assert.equal(jwt.verify(token, testSecret).id, user.id)

    const cookie = response.headers.get("set-cookie").split(";")[0]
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

    delete process.env.JWT_SECRET
    const misconfigured = await register()
    assert.equal(misconfigured.status, 503)
    assert.equal((await misconfigured.json()).code, "AUTH_UNAVAILABLE")
    assert.equal(databaseCalls, 0)
})

test("startup reports an occupied port and exits without claiming to listen", async t => {
    process.env.MONGO_URI = "mongodb://unused.test"
    t.after(() => { delete process.env.MONGO_URI })
    t.mock.method(mongoose, "connect", async () => mongoose)
    const logs = t.mock.method(console, "log", () => {})
    const errors = t.mock.method(console, "error", () => {})
    const listen = app.listen.bind(app)
    t.mock.method(app, "listen", (port, callback) => {
        assert.equal(port, 3000)
        return listen(server.address().port, "127.0.0.1", callback)
    })
    const exitCode = new Promise(resolve => t.mock.method(process, "exit", resolve))

    require("./server")
    assert.equal(await exitCode, 1)
    assert.deepEqual(logs.mock.calls.map(call => call.arguments[0]), ["Connected to Database"])
    assert.deepEqual(errors.mock.calls.map(call => call.arguments[0]), [
        "Port 3000 is already in use. Stop the existing server before restarting."
    ])
})
