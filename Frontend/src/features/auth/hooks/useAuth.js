import { useContext } from "react"
import { AuthContext } from "../auth.context.js"
import { login, logout, register } from "../services/auth.api"

export function useAuth() {
    const context = useContext(AuthContext)
    if (!context) throw new Error("useAuth must be used within an AuthProvider")

    const { user, setUser, loading, sessionError } = context

    async function authenticate(request, details) {
        const data = await request(details)
        if (!data?.user?.id) throw new Error("The server didn’t return your user details. Please try again.")
        setUser(data.user)
    }

    const handleLogin = details => authenticate(login, details)
    const handleRegister = details => authenticate(register, details)

    async function handleLogout() {
        await logout()
        setUser(null)
    }

    return { user, loading, sessionError, handleRegister, handleLogin, handleLogout }
}
