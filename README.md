# FreshScan AI

FreshScan AI is a full-stack web app for AI-assisted produce freshness inspection. It records or uploads a short inspection video, extracts diverse frames on the backend, analyzes them with Google Gemini, and returns a structured freshness report with confidence, shelf-life, and storage guidance.

## Actual Features

- Guided video inspection flow (record in browser or upload a video clip)
- Backend frame extraction (`ffmpeg-static`) and perceptual-hash frame curation (`sharp`)
- Multi-frame Gemini analysis with aggregation, confidence reasoning, and rescan guidance
- Single-image analysis API (`POST /api/analyze`) for JPEG/PNG/WebP uploads
- Structured report UI with copy-summary and print/save-PDF actions
- User accounts (register/login/me) with scrypt-hashed passwords and signed bearer tokens
- Private scan history stored in SQLite (per-user ownership enforced)
- Guest scanning supported; guest scans are not saved to private history
- Security controls: server-side API key use, CORS allowlist, rate limiting, upload/JSON validation, safe error responses
- Dockerized production build (serves built frontend from backend) and GitHub Actions CI

## Tech Stack

- **Frontend:** React 19, Vite 8, React Router, Axios, Vitest, Testing Library, oxlint
- **Backend:** Node.js, Express 5, Multer, Sharp, ffmpeg-static, `@google/genai`, SQLite (`node:sqlite`)
- **AI:** Google Gemini API (server-side only)
- **DevOps:** Docker, GitHub Actions CI

## Repository Layout

```text
backend/    Express API, Gemini integration, video/frame pipeline, auth/history DB
frontend/   React SPA (Vite)
config/     Shared cert-path helper
Dockerfile  Production image (builds frontend + runs backend)
```

## Prerequisites

- Node.js 26 recommended (CI/Docker use Node 26). Node 24+ may work locally.
- npm
- Docker (optional)
- OpenSSL only for optional local HTTPS/camera-on-phone testing

## Local Setup

1. Install dependencies:

```powershell
cd backend
npm install
cd ..\frontend
npm install
```

2. Create env files from examples:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

3. Set required backend values in `backend/.env`:

- `GEMINI_API_KEY` = your Google AI Studio key (keep server-side only)
- `AUTH_SECRET` = long random secret (required for production; recommended locally)
- `ALLOWED_ORIGINS` = frontend origin(s), e.g. `http://localhost:5173`

4. Set frontend API URL in `frontend/.env`:

- `VITE_API_URL=http://localhost:3001` (match backend port/protocol)

Never commit `.env` files, API keys, certificates, or private keys.

## Run Locally (HTTP)

Backend:

```powershell
cd backend
npm run dev
```

Frontend:

```powershell
cd frontend
npm run dev
```

Open the Vite URL (usually `http://localhost:5173`). The backend listens on `http://localhost:3001` by default.

## Configuration

### Backend (`backend/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | (required for AI) | Google AI Studio key (server-side only) |
| `GEMINI_MODEL` | `gemini-flash-lite-latest` | Gemini model id |
| `ALLOWED_ORIGINS` | localhost 5173/5174 | Comma-separated CORS allowlist (`*` ignored in production) |
| `PORT` | `3001` | API port |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Rate-limit window (ms) |
| `RATE_LIMIT_MAX` | `30` | Max AI requests per IP/window |
| `TRUST_PROXY` | empty/false | Set `1` (or hop count) behind a trusted reverse proxy |
| `HTTPS` | `false` | Serve backend over HTTPS (local certs required) |
| `CERT_DIR` | `<repo>/certs` | Local cert directory (for HTTPS dev) |
| `FRONTEND_DIST` | empty | Serve built frontend from this directory |
| `SCAN_DB_PATH` | `backend/data/freshscan.db` | SQLite path (`:memory:` supported) |
| `AUTH_SECRET` | empty | Token-signing secret; required in production |

### Frontend (`frontend/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:3001` | Backend base URL |
| `HTTPS` | `false` | Vite dev HTTPS (local certs required) |
| `CERT_DIR` | `<repo>/certs` | Local cert directory (for HTTPS dev) |

## API (Main Endpoints)

- `GET /api/health` - health/status (`aiConfigured` boolean)
- `POST /api/analyze` - image freshness analysis (multipart `image`)
- `POST /api/video-scan` - video freshness analysis (multipart `video`)
- `POST /api/guided-capture/next` - next guided-capture instruction
- `POST /api/auth/register` / `POST /api/auth/login` / `GET /api/auth/me`
- `GET /api/history` / `GET /api/history/:id` / `DELETE /api/history/:id` (auth required)

Scan history stores result JSON only (no raw media). History is private to the signed-in user.

## Tests / Build

Backend:

```powershell
cd backend
npm test
```

Frontend:

```powershell
cd frontend
npm run lint
npm test
npm run build
```

Live E2E scripts (`backend/test/*.e2e.live.js`) require a valid `GEMINI_API_KEY` and are not part of the default test command.

## Docker

Build from repo root. `VITE_API_URL` is baked into the frontend at build time:

```powershell
docker build --build-arg VITE_API_URL=https://your-backend.example.com -t freshscan-ai .
docker run --env-file backend/.env -p 3001:3001 freshscan-ai
```

For persistent history in containers, mount a volume and/or set `SCAN_DB_PATH` to a mounted path.

## Production / Deployment Notes

- Keep `GEMINI_API_KEY` and `AUTH_SECRET` in host/hosting secret settings (never in git, never baked into images).
- Set `ALLOWED_ORIGINS` to exact frontend origin(s).
- Behind a reverse proxy, set `TRUST_PROXY` appropriately and ensure forwarded headers are trusted/overwritten correctly.
- Use HTTPS for camera access on non-localhost devices.
- The backend enforces upload/rate limits, but you should also apply platform quotas/monitoring to control Gemini API usage/cost.

## Security / Publishing Checklist

- `.env` files are ignored; use `.env.example` placeholders only.
- Certs/keys (`*.pem`, `*.key`, `certs/`) are ignored.
- No raw media is persisted; scan DB stores JSON results.
- Before publishing, confirm no secrets in source/staged files/git history and rotate any key that was ever exposed.

## License

No license file is currently included. Add one before public reuse if needed.
