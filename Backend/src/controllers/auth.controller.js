const userModel=require('../models/user.model');
const bcrypt = require('bcrypt');
const jwt=require('jsonwebtoken');
const tokenBlacklistModel=require('../models/blacklist.model');



/**
 * @name registerUserController
 * @description Register a new user,expects username,email and password in the request body and creates a new user in the database
 * @access Public
 */
async function registerUserController(req,res){
    const {username,email,password} = req.body || {};

   if(!username || !email || !password){
    return res.status(400).json(
        {message:'Please provide username,email and password'}
    );
   }
   const isUserExist=await userModel.findOne({
    $or:[
        {username},
        {email}
    ]
   });

   if(isUserExist){
        return res.status(400).json({message:'User already exists'});
   }else{
    const hashedPassword=await bcrypt.hash(password,10);
    const user=await userModel.create({
        username,
        email,
        password:hashedPassword
    });

    const token=jwt.sign(
        {id:user._id,username:user.username},
        process.env.JWT_SECRET,{expiresIn:'1d'}
    );
    res.cookie('token',token)


    return res.status(201).json({message:'User registered successfully',user:{
        id:user._id,
        username:user.username,
        email:user.email
    }, token });
   }
}

   /**
    * @name loginUserController
    * @description Login a user, expects email and password in the request body and returns a JWT token if the credentials are valid
    * @access Public
    */

   async function loginUserController(req,res){
    const {email,password}=req.body;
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
        process.env.JWT_SECRET,{expiresIn:'1d'}
    );
    res.cookie('token',token);

    return res.status(200).json({message:'Login successful',user:{
        id:user._id,
        username:user.username,
        email:user.email
    }, token });
}

/**
 * @name logoutUserController
 * @description Logout a user by clearing the token from cookies and adding the token to the blacklist
 * @access Public
 */
async function logoutUserController(req,res){
    const token=req.cookies.token;
    if(token){
        await tokenBlacklistModel.create({token});
        res.clearCookie('token');
        res.status(200).json({message:'Logout successful'});
    }else{
        res.status(400).json({message:'No token found in cookies'});
    }
}
/**
 * @name getMeController
 * @description Get the details of the currently logged in user, expects a valid JWT token in the cookies and returns the user details excluding the password
 * @access Private
 */

async function getMeController(req,res){
    const userId=req.user.id;
    const user=await userModel.findById(userId).select('-password');
    res.status(200).json({
        message:'User details fetched successfully',
        user:{id:user._id,
        username:user.username,
        email:user.email
    }});
}

module.exports={registerUserController, loginUserController, logoutUserController, getMeController};