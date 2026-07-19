const jwt=require('jsonwebtoken');
const tokenBlacklistModel=require('../models/blacklist.model');


async function authUser(req,res,next){
    const token=req.cookies.token;
    if(!token){
        return res.status(401).json({message:'Access denied. No token provided.'});
    }

    const isTokenBlacklisted=await tokenBlacklistModel.findOne({token});
    if(isTokenBlacklisted){
        return res.status(401).json({message:'Token is invlidated. Please login again.'});
    }
    try{
        const decoded=jwt.verify(token,process.env.JWT_SECRET);
        //decoded retuns the payload of the token which contains userId and email. We can use this information to identify the user in the next middleware or controller.
        req.user=decoded;
        next();
    }catch(err){
        return res.status(400).json({message:'Invalid token.'});
    }
}
module.exports={authUser};