const express = require("express")
const cookieParser = require("cookie-parser")
const cors = require("cors")
const { isDatabaseConnected } = require("./config/database")
const { errorHandler } = require("./middlewares/error.middleware")
const authRouter = require("./routes/auth.routes")
const interviewRouter = require("./routes/interview.routes")

function createApp(config) {
    const app = express()
    app.locals.config = config
    app.locals.shuttingDown = false
    app.disable("x-powered-by")
    app.set("trust proxy", config.trustedProxies.length ? config.trustedProxies : false)

    app.use((_req, res, next) => {
        res.set("Cache-Control", "no-store")
        if (app.locals.shuttingDown) res.set("Connection", "close")
        next()
    })

    app.get("/health", (_req, res) => res.json({ status: "ok" }))
    app.get("/ready", (_req, res) => {
        const ready = !app.locals.shuttingDown && isDatabaseConnected()
        res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "unavailable" })
    })

    app.use("/api", (_req, res, next) => {
        if (app.locals.shuttingDown) return res.status(503).json({ status: "unavailable" })
        res.vary("Origin")
        next()
    }, cors({
        origin: (origin, callback) => callback(null, config.corsOrigins.has(origin)),
        credentials: true
    }))
    app.use("/api", express.json(), cookieParser())
    app.use("/api/auth", authRouter)
    app.use("/api/interview", interviewRouter)
    app.use((_req, res) => res.status(404).json({ code: "NOT_FOUND", message: "Not found." }))
    app.use(errorHandler)

    return app
}

module.exports = createApp
