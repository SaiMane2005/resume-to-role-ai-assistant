# Resume to Role AI Assistant

## Run locally

Use Node 22.18 or newer in the Node 22 series, or Node 24 or newer. If you have no local backend environment file yet, copy `Backend/.env.example` to `Backend/src/.env` and fill in your private settings. Existing shell environment variables take precedence. The backend can run locally without a Gemini key for authentication and health checks. AI features require a key.

Open two terminals at the repository root.

```sh
cd Backend
npm ci
npm run dev
```

```sh
cd Frontend
npm ci
npm run dev
```

Open the URL printed by Vite. Vite forwards `/api` to the backend at port 3000 by default. If you change the backend port, set `DEV_API_PROXY_TARGET` to the matching origin in `Frontend/.env.local`. Run `npm start` in `Backend` to start without file watching. Run `npm run build` in `Frontend` to produce `Frontend/dist`.

## Production configuration

Set backend variables in the process environment. Use `NODE_ENV=production` to issue Secure cookies. Set `MONGO_URI`, `JWT_SECRET`, and `GOOGLE_GENAI_API_KEY` through the deployment's secret store. Keep all backend credentials out of frontend environment files. Vite's `VITE_API_ORIGIN` is a public build-time value.

For the standard deployment, serve the frontend over HTTPS and forward `/api/` to the backend with its path intact. Leave `VITE_API_ORIGIN` and `CORS_ALLOWED_ORIGINS` empty. For a same-site frontend hosted at a different origin, set the public API origin at build time and add the exact frontend origin to `CORS_ALLOWED_ORIGINS`. Session cookies use SameSite=Lax, so this configuration is intended for same-site browsers.

The app ignores forwarded proxy headers by default. The Secure cookie setting already works with HTTPS terminated at the proxy. If Express needs forwarded client addresses or scheme information, set `TRUST_PROXY` to the actual proxy IPs or narrowly scoped private CIDRs, and restrict direct network access to the backend. Configure the trusted proxy to replace incoming `X-Forwarded-For`, `X-Forwarded-Host`, and `X-Forwarded-Proto` headers.

Authentication uses the HttpOnly session cookie. To sign out, send a credentialed POST to `/api/auth/logout`. Login and registration return user details while setting the cookie.

## Health checks

```sh
curl -i http://127.0.0.1:3000/health
curl -i http://127.0.0.1:3000/ready
```

Use the configured backend port in these commands. Health returns 200 as soon as HTTP is listening. Readiness returns 503 until MongoDB connects, and returns 503 again if MongoDB disconnects or shutdown begins. Shutdown stops new connections, gives active HTTP requests up to `SHUTDOWN_TIMEOUT_MS` to finish, then closes MongoDB. The total process deadline includes an additional five seconds for cleanup.

## Regression checks

Run `npm test` in `Backend` and `npm run lint` and `npm run build` in `Frontend`. After the build, run `npm run test:browser` in `Backend`. The browser regression uses a build with the default same-origin API setting. Run `npm audit` from each app directory.
