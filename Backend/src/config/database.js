const mongoose = require("mongoose")

async function connectDB(uri) {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
}

function isDatabaseConnected() {
    return mongoose.connection.readyState === 1
}

function disconnectDB() {
    return mongoose.disconnect()
}

module.exports = { connectDB, disconnectDB, isDatabaseConnected }
