import { useState } from 'react'
import { useLocation, useNavigate, Link } from 'react-router'
import "../auth.form.scss"
import { useAuth } from '../hooks/useAuth'

const Login = () => {

    const { loading, handleLogin } = useAuth()
    const navigate = useNavigate()
    const { state } = useLocation()
    const [ submitting, setSubmitting ] = useState(false)
    const [ error, setError ] = useState(state?.message)

    const [ email, setEmail ] = useState("")
    const [ password, setPassword ] = useState("")

    const handleSubmit = async (e) => {
        e.preventDefault()
        setSubmitting(true)
        setError(null)
        try {
            await handleLogin({ email, password })
            navigate(state?.returnTo ?? '/', { replace: true })
        } catch (error) {
            setError(error.message)
        } finally {
            setSubmitting(false)
        }
    }

   if (loading) {
    return (
        <main className="loading-page">
            <div className="spinner"></div>
            <p>Logging in...</p>
        </main>
    );
}


    return (
        <main>
            <div className="form-container">
                <h1>Login</h1>
                <form onSubmit={handleSubmit}>
                    {error && <p role='alert'>{error}</p>}
                    <div className="input-group">
                        <label htmlFor="email">Email</label>
                        <input
                            onChange={(e) => { setEmail(e.target.value) }}
                            type="email" id="email" name='email' placeholder='Enter email address' required />
                    </div>
                    <div className="input-group">
                        <label htmlFor="password">Password</label>
                        <input
                            onChange={(e) => { setPassword(e.target.value) }}
                            type="password" id="password" name='password' placeholder='Enter password' required />
                    </div>
                    <button className='button primary-button' disabled={submitting}>{submitting ? 'Logging in…' : 'Login'}</button>
                </form>
                <p>Don't have an account? <Link to={"/register"} >Register</Link> </p>
            </div>
        </main>
    )
}

export default Login
