import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../auth.form.scss';
import { useAuth } from "../hooks/useAuth";

const Register = () => {
  const navigate=useNavigate();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const {loading,handleRegister}=useAuth()

  const  handleSubmit = async(e) => {
   e.preventDefault();
   await handleRegister({username,email,password})
   navigate("/")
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
      <div className="form-c">
        <h1>Register</h1>
        <form action="" onSubmit={handleSubmit}>
          <div className="input-group">
            <label htmlFor="username">Username</label>
            <input
              onChange={(e)=>{setUsername(e.target.value)}}
             type="text" id="username" name="username" placeholder="Enter your username" required />
          </div>
          <div className="input-group">
            <label htmlFor="email">Email</label>
            <input
            onChange={(e)=>{setEmail(e.target.value)}}
             type="email" id="email" name="email" placeholder="Enter your email" required />
          </div>

          <div className="input-group">
            <label htmlFor="password">Password</label>
            <input
            onChange={(e)=>{setPassword(e.target.value)}}
            type="password" id="password" name="password" placeholder="Enter your password" required />
          </div>
          <button className='button button-primary' type="submit">Register</button>
        </form>
        <p>Already have an account? <Link to="/login" className='button button-secondary'>Login</Link></p>
      </div>
    </main>
  )
}

export default Register
