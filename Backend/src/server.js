const app = require('./app');
const connectDB = require('./config/database');

async function startServer() {
    if (!process.env.MONGO_URI?.trim() || !process.env.JWT_SECRET?.trim()) {
        console.error('Set MONGO_URI and JWT_SECRET in the backend environment before starting the server.');
        process.exitCode = 1;
        return;
    }

    try {
        await connectDB();
    } catch {
        console.error('Could not connect to MongoDB. Check the backend connection settings and Atlas network access.');
        process.exitCode = 1;
        return;
    }

    app.listen(3000, (error) => {
        if (error) {
            if (error.code === 'EADDRINUSE') {
                console.error('Port 3000 is already in use. Stop the existing server before restarting.');
            } else {
                console.error('Could not listen on port 3000.');
            }
            return process.exit(1);
        }
        console.log('Server is running on port 3000');
    });
}

startServer();
