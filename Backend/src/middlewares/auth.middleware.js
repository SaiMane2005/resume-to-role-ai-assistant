const jwt=require('jsonwebtoken');
const tokenBlacklistModel=require('../models/blacklist.model');
const { RequestError } = require('./error.middleware');


async function authUser(req,res,next){
    const token = req.cookies?.token;
    if (!token) {
        throw new RequestError(401, 'SIGN_IN_REQUIRED', 'Please sign in to continue.');
    }

    if (!process.env.JWT_SECRET?.trim()) {
        throw new RequestError(503, 'AUTH_UNAVAILABLE', 'Sign-in is temporarily unavailable. Please try again later.');
    }
    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
        res.clearCookie('token');
        throw new RequestError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }

    if (await tokenBlacklistModel.findOne({ token })) {
        res.clearCookie('token');
        throw new RequestError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }
    next();
}
module.exports={authUser};
