require("dotenv").config({ path: require("node:path").join(__dirname, ".env"), quiet: true });

const express = require("express")
const cookieParser = require("cookie-parser")
const cors = require("cors")
const { errorHandler } = require("./middlewares/error.middleware")

const app = express()

app.use(cors({
    origin: "http://localhost:5173",
    credentials: true
}))
app.use(express.json())
app.use(cookieParser())

/* require all the routes here */
const authRouter = require("./routes/auth.routes")
const interviewRouter = require("./routes/interview.routes")


/* using all the routes here */
app.use("/api/auth", authRouter)
app.use("/api/interview", interviewRouter)
app.use(errorHandler)



module.exports = app
