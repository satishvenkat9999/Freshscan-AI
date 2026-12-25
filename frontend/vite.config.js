import fs from 'node:fs'
import { createRequire } from 'node:module'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const require = createRequire(import.meta.url)
const { findCertPair, REPO_ROOT } = require('../config/certPaths.cjs')

function isHttpsRequested(env) {
  return String(env.HTTPS).toLowerCase() === 'true'
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const config = { plugins: [react()] }

  // Only touch certificates for the dev/preview server, never for builds.
  if (command !== 'serve') return config

  // Shell environment takes precedence over .env values.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const server = { host: true }

  if (isHttpsRequested(env)) {
    const pair = findCertPair(env)
    if (pair.missing) {
      console.warn('[vite] HTTPS was requested but no certificates were found.')
      console.warn(`[vite] Looked in: ${pair.dir}`)
      console.warn('[vite] Expected key.pem and cert.pem, or set CERT_DIR.')
      console.warn('[vite] Falling back to HTTP. See README.md for certificate generation steps.')
    } else {
      if (pair.isLegacyDir) {
        console.warn(`[vite] Using legacy certificate directory: ${pair.dir}`)
        console.warn(`[vite] For a stable setup, move key.pem and cert.pem into ${REPO_ROOT}\\certs or set CERT_DIR to an absolute path.`)
      }
      server.https = {
        key: fs.readFileSync(pair.keyPath),
        cert: fs.readFileSync(pair.certPath),
      }
    }
  }

  config.server = server
  return config
})
