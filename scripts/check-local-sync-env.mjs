import { existsSync, readFileSync } from 'node:fs'

const envPath = '.env.local'
const required = [
  'SUPABASE_URL',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GEMINI_API_KEY',
  'TOKEN_ENCRYPTION_KEY',
]

if (!existsSync(envPath)) {
  console.error('Local sync is not configured. Copy .env.local.example to .env.local and fill in the server-only credentials.')
  process.exit(1)
}

const values = Object.fromEntries(readFileSync(envPath, 'utf8')
  .split(/\r?\n/)
  .map(line => line.trim())
  .filter(line => line && !line.startsWith('#') && line.includes('='))
  .map(line => {
    const separator = line.indexOf('=')
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()]
  }))

const missing = required.filter(key => !values[key] || /^(your-|base64-for|replace-)/i.test(values[key]))
const hasPublishableKey = values.SUPABASE_PUBLISHABLE_KEY || values.SUPABASE_ANON_KEY
const hasSecretKey = values.SUPABASE_SECRET_KEY || values.SUPABASE_SERVICE_ROLE_KEY
if (!hasPublishableKey || /^(your-|replace-)/i.test(hasPublishableKey)) missing.push('SUPABASE_PUBLISHABLE_KEY')
if (!hasSecretKey || /^(your-|replace-)/i.test(hasSecretKey)) missing.push('SUPABASE_SECRET_KEY')
if (missing.length) {
  console.error(`Fill these values in .env.local before starting local sync: ${missing.join(', ')}`)
  process.exit(1)
}

try {
  const decodedKey = Buffer.from(values.TOKEN_ENCRYPTION_KEY, 'base64')
  if (decodedKey.length !== 32) throw new Error()
} catch {
  console.error('TOKEN_ENCRYPTION_KEY must be base64 encoding of exactly 32 random bytes.')
  process.exit(1)
}
