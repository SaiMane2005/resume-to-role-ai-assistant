const multer = require("multer")

class RequestError extends Error {
    constructor(status, code, message) {
        super(message)
        this.status = status
        this.code = code
    }
}

function errorHandler(error, req, res, next) {
    if (res.headersSent) return res.destroy()

    if (error instanceof multer.MulterError) {
        error = error.code === "LIMIT_FILE_SIZE"
            ? new RequestError(413, "RESUME_TOO_LARGE", "Your resume must be 3 MB or smaller.")
            : new RequestError(400, "INVALID_UPLOAD", "Upload a single PDF resume and try again.")
    } else if (error.type === "entity.parse.failed") {
        error = new RequestError(400, "INVALID_JSON", "The request contained invalid JSON.")
    } else if (error.type === "entity.too.large") {
        error = new RequestError(413, "REQUEST_TOO_LARGE", "The request is too large.")
    } else if (/^(Mongo|Mongoose)/.test(error.name)) {
        error = new RequestError(503, "DATABASE_UNAVAILABLE", "The database is temporarily unavailable. Please try again.")
    }

    if (!(error instanceof RequestError)) {
        error = new RequestError(500, "UNEXPECTED_ERROR", "Something went wrong on the server. Please try again.")
    }

    if (error.status >= 500) console.error(`API request failed (${error.code}).`)
    res.status(error.status).json({ code: error.code, message: error.message })
}

module.exports = { RequestError, errorHandler }
