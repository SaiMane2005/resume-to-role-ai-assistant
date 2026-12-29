const { isIP } = require("node:net")
const { join } = require("node:path")

require("dotenv").config({ path: join(__dirname, "../.env"), quiet: true })

class ConfigError extends Error {}

function integer(value, name, fallback, max) {
    if (value === undefined) return fallback
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) {
        throw new ConfigError(`${name} must be an integer from 1 to ${max}.`)
    }
    return Number(value)
}

function splitList(value = "") {
    return value.split(",").map(entry => entry.trim()).filter(Boolean)
}

function parseOrigin(value) {
    if (URL.canParse(value)) {
        const url = new URL(value)
        if (["https:", "http:"].includes(url.protocol) && value === url.origin) return url.origin
    }
    throw new ConfigError("CORS_ALLOWED_ORIGINS must contain only exact HTTP or HTTPS origins without paths.")
}

function isProxyAddress(value) {
    const [address, prefix, extra] = value.split("/")
    const version = isIP(address)
    if (!version || extra !== undefined) return false
    if (prefix === undefined) return true
    return /^[1-9]\d*$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128)
}

function readConfig(env = process.env) {
    const mode = env.NODE_ENV ?? "development"
    if (!["development", "production", "test"].includes(mode)) {
        throw new ConfigError("NODE_ENV must be development, production, or test.")
    }
    const production = mode === "production"
    const required = ["MONGO_URI", "JWT_SECRET"]
    if (production) required.push("GOOGLE_GENAI_API_KEY")
    const missing = required.filter(name => !env[name]?.trim())
    if (missing.length) {
        throw new ConfigError(`Missing required environment variables: ${missing.join(", ")}.`)
    }
    if (!/^mongodb(?:\+srv)?:\/\/[^\s]+$/.test(env.MONGO_URI.trim())) {
        throw new ConfigError("MONGO_URI must be a MongoDB connection string.")
    }

    const trustedProxies = splitList(env.TRUST_PROXY)
    if (!trustedProxies.every(isProxyAddress)) {
        throw new ConfigError("TRUST_PROXY must contain specific IP addresses or CIDR ranges.")
    }

    return {
        port: integer(env.PORT, "PORT", 3000, 65535),
        shutdownTimeoutMs: integer(env.SHUTDOWN_TIMEOUT_MS, "SHUTDOWN_TIMEOUT_MS", 30000, 120000),
        mongoUri: env.MONGO_URI.trim(),
        jwtSecret: env.JWT_SECRET,
        aiApiKey: env.GOOGLE_GENAI_API_KEY?.trim(),
        corsOrigins: new Set(splitList(env.CORS_ALLOWED_ORIGINS).map(parseOrigin)),
        trustedProxies,
        cookieOptions: { httpOnly: true, secure: production, sameSite: "lax", path: "/" }
    }
}

module.exports = { ConfigError, readConfig }
