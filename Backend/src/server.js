const { createServer } = require("node:http")
const { ConfigError, readConfig } = require("./config/env")
const createApp = require("./app")
const { connectDB, disconnectDB } = require("./config/database")

const databaseRetryDelayMs = 5000
const databaseShutdownGraceMs = 5000

function startServer(config) {
    const app = createApp(config)
    const server = createServer(app)
    let connectionAttempt
    let retryTimer
    let shutdownPromise

    async function connect() {
        try {
            await connectDB(config.mongoUri)
            if (!app.locals.shuttingDown) console.log("Connected to MongoDB.")
        } catch {
            if (app.locals.shuttingDown) return
            console.error("Could not connect to MongoDB. Retrying.")
            retryTimer = setTimeout(beginConnection, databaseRetryDelayMs)
        }
    }

    function beginConnection() {
        connectionAttempt = connect()
    }

    function onSignal() {
        if (shutdownPromise) return
        void shutdown().then(() => process.exit(process.exitCode || 0))
    }

    function shutdown() {
        if (shutdownPromise) return shutdownPromise
        app.locals.shuttingDown = true
        clearTimeout(retryTimer)

        shutdownPromise = (async () => {
            const forceExit = setTimeout(() => {
                console.error("Shutdown deadline exceeded.")
                process.exit(1)
            }, config.shutdownTimeoutMs + databaseShutdownGraceMs)
            const drainTimer = setTimeout(() => {
                console.error("HTTP drain deadline exceeded. Closing remaining connections.")
                server.closeAllConnections()
            }, config.shutdownTimeoutMs)

            try {
                await new Promise((resolve, reject) => server.close(error => {
                    if (error && error.code !== "ERR_SERVER_NOT_RUNNING") return reject(error)
                    resolve()
                }))
            } catch {
                console.error("Could not close the HTTP server cleanly.")
                process.exitCode = 1
            } finally {
                clearTimeout(drainTimer)
            }

            try {
                if (connectionAttempt) {
                    await connectionAttempt
                    await disconnectDB()
                }
            } catch {
                console.error("Could not close MongoDB connections cleanly.")
                process.exitCode = 1
            } finally {
                clearTimeout(forceExit)
                process.off("SIGTERM", onSignal)
                process.off("SIGINT", onSignal)
            }
        })()
        return shutdownPromise
    }

    process.on("SIGTERM", onSignal)
    process.on("SIGINT", onSignal)

    server.once("listening", () => {
        if (app.locals.shuttingDown) return
        console.log(`Server is listening on port ${server.address().port}.`)
        beginConnection()
    })
    server.on("error", error => {
        if (error.code === "EADDRINUSE") {
            console.error(`Port ${config.port} is already in use. Stop the existing server before restarting.`)
        } else {
            console.error("Could not listen for HTTP requests.")
        }
        process.exitCode = 1
        void shutdown()
    })

    server.listen(config.port, "0.0.0.0")
    return { server, shutdown }
}

if (require.main === module) {
    try {
        startServer(readConfig())
    } catch (error) {
        console.error(error instanceof ConfigError ? error.message : "Could not start the server.")
        process.exitCode = 1
    }
}

module.exports = { startServer }
