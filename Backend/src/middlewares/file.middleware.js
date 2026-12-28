const multer = require("multer")
const { RequestError } = require("./error.middleware")


const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 3 * 1024 * 1024 // 3MB
    }
})


const parseResume = upload.single("resume")

function uploadResume(req, res, next) {
    parseResume(req, res, error => {
        if (error && !(error instanceof multer.MulterError)) {
            return next(new RequestError(400, "INVALID_UPLOAD", "Couldn’t read the upload. Select your PDF again and retry."))
        }
        next(error)
    })
}

module.exports = uploadResume
