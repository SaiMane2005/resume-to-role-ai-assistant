import axios from "axios"

export const api = axios.create({
    baseURL: import.meta.env.VITE_API_ORIGIN?.trim() || undefined,
    withCredentials: true,
    timeout: 120000
})

api.interceptors.response.use(undefined, async (error) => {
    if (axios.isCancel(error)) throw error

    const { status } = error.response ?? {}
    let body = error.response?.data
    if (body instanceof Blob && body.type.includes("application/json")) {
        body = await body.text().then(JSON.parse).catch(() => null)
    }

    let message = body?.message
    if (typeof message !== "string" || !message) {
        if (error.code === "ECONNABORTED") {
            message = "The request took too long. Please try again."
        } else if (!error.response) {
            message = "Couldn’t reach the server. Check that the backend is running and try again."
        } else {
            message = "Something went wrong. Please try again."
        }
    }
    throw Object.assign(new Error(message), { status, code: body?.code })
})
