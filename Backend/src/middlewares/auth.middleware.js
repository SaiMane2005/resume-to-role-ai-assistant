const jwt=require('jsonwebtoken');
const tokenBlacklistModel=require('../models/blacklist.model');
const { RequestError } = require('./error.middleware');


async function authUser(req,res,next){
    const { jwtSecret, cookieOptions } = req.app.locals.config;
    const token = req.cookies?.token;
    if (!token) {
        throw new RequestError(401, 'SIGN_IN_REQUIRED', 'Please sign in to continue.');
    }

    try {
        req.user = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    } catch {
        res.clearCookie('token', cookieOptions);
        throw new RequestError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }

    if (await tokenBlacklistModel.findOne({ token })) {
        res.clearCookie('token', cookieOptions);
        throw new RequestError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');
    }
    next();
}
module.exports={authUser};
