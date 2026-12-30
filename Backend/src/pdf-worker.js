const fs = require("node:fs")
const express = require("express")
const { maxHtmlBytes, renderPdf, socketPath } = require("./services/pdf-renderer")

const app = express()
let busy = false
app.get("/health", (_req, res) => res.sendStatus(200))
app.post("/render", express.text({ type: "text/html", limit: maxHtmlBytes }), async (req, res) => {
    if (typeof req.body !== "string") return res.sendStatus(400)
    if (busy) return res.sendStatus(503)
    busy = true
    try {
        res.type("pdf").send(Buffer.from(await renderPdf(req.body)))
    } catch {
        res.sendStatus(500)
    } finally {
        busy = false
    }
})
app.use((error, _req, res, _next) => res.sendStatus(error.status === 413 ? 413 : 500))

process.umask(0o077)
// Compose replaces the previous worker before starting its successor.
if (fs.existsSync(socketPath)) {
    if (!fs.lstatSync(socketPath).isSocket()) throw new Error("Unexpected PDF socket path.")
    fs.unlinkSync(socketPath)
}
app.listen(socketPath)
