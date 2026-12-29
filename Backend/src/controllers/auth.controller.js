const userModel=require('../models/user.model');
const bcrypt = require('bcrypt');
const jwt=require('jsonwebtoken');
const tokenBlacklistModel=require('../models/blacklist.model');
const { RequestError } = require('../middlewares/error.middleware');



/**
 * @name registerUserController
 * @description Register a new user,expects username,email and password in the request body and creates a new user in the database
 * @access Public
 */
async function registerUserController(req,res){
    const { username, email, password } = req.body || {};
    if (typeof username !== 'string' || !username.trim()
        || typeof email !== 'string' || !email.trim()
        || typeof password !== 'string' || !password) {
        throw new RequestError(400, 'INVALID_REGISTRATION', 'Please provide a username, email, and password.');
    }

    const { jwtSecret, cookieOptions } = req.app.locals.config;

    const duplicateAccount = () => new RequestError(409, 'USER_ALREADY_EXISTS', 'That username or email is already in use.');
    if (await userModel.findOne({ $or: [{ username }, { email }] })) {
        throw duplicateAccount();
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    let user;
    try {
        user = await userModel.create({ username, email, password: hashedPassword });
    } catch (error) {
        if (error.code === 11000) throw duplicateAccount();
        throw error;
    }

    const token = jwt.sign({ id: user._id, username: user.username }, jwtSecret, { expiresIn: '1d' });
    res.cookie('token', token, cookieOptions);
    return res.status(201).json({
        message: 'User registered successfully',
        user: { id: user._id, username: user.username, email: user.email }
    });
}

   /**
    * @name loginUserController
    * @description Login a user, expects email and password in the request body and returns a JWT token if the credentials are valid
    * @access Public
    */

   async function loginUserController(req,res){
    const { jwtSecret, cookieOptions } = req.app.locals.config;
    const {email,password}=req.body || {};
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
        throw new RequestError(400, 'INVALID_LOGIN', 'Enter your email and password to sign in.');
    }
    const user=await userModel.findOne({email});
    if(!user){
        return res.status(400).json({message:'Invalid email or password'});
    }
    const isPasswordValid=await bcrypt.compare(password,user.password);

    if(!isPasswordValid){
        return res.status(400).json({message:'Invalid email or password'});
    }
    const token=jwt.sign(
        {id:user._id,username:user.username},
        jwtSecret,{expiresIn:'1d'}
    );
    res.cookie('token', token, cookieOptions);

    return res.status(200).json({message:'Login successful',user:{
        id:user._id,
        username:user.username,
        email:user.email
    } });
}

/**
 * @name logoutUserController
 * @description Logout a user by clearing the token from cookies and adding the token to the blacklist
 * @access Public
 */
async function logoutUserController(req,res){
    const token = req.cookies.token;
    const { jwtSecret, cookieOptions } = req.app.locals.config;
    if (!token) return res.status(400).json({ message: 'No token found in cookies' });

    try {
        jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    } catch {
        res.clearCookie('token', cookieOptions);
        return res.status(200).json({ message: 'Logout successful' });
    }

    await tokenBlacklistModel.create({ token });
    res.clearCookie('token', cookieOptions);
    return res.status(200).json({ message: 'Logout successful' });
}
/**
 * @name getMeController
 * @description Get the details of the currently logged in user, expects a valid JWT token in the cookies and returns the user details excluding the password
 * @access Private
 */

async function getMeController(req,res){
    const userId=req.user.id;
    const user=await userModel.findById(userId).select('-password');
    if (!user) {
        res.clearCookie('token', req.app.locals.config.cookieOptions);
        throw new RequestError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }
    res.status(200).json({
        message:'User details fetched successfully',
        user:{id:user._id,
        username:user.username,
        email:user.email
    }});
}

module.exports={registerUserController, loginUserController, logoutUserController, getMeController};
