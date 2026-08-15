# Job Application Tracker

## The Big-Picture Order (and Why)

Build in this order:

**1. Database Schema → 2. Auth (Google OAuth + Supabase) → 3. Backend Logic (Fetch + Classify Emails) → 4. Frontend (React Dashboard)**

Why this order: your frontend is just a *display* for data. If you build the UI first, you'll end up hardcoding fake data, then rebuilding the UI anyway once you see what real data actually looks like. Design the data shape first, get real data flowing into it, *then* build the screen that shows it.

This also means every step you complete is independently testable — you're never debugging five layers at once.

---

## Step 0 — Project Setup

### 1. Install Node.js

Install Node.js v18+ if you don't have it.

Check your version:

```bash
node -v
```

### 2. Create the React App

```bash
npm create vite@latest job-tracker -- --template react
cd job-tracker
npm install
```

### 3. Install Tailwind CSS

```bash
npm install -D tailwindcss postcss autoprefixer
npx tailwindcss init -p
```

### 4. Set Up GitHub

Create a GitHub repository for the project before writing real code.

Commit early and commit often — Git is your undo button and this project can also become a portfolio piece.

---

## Step 1 — Design the Database Schema

Before writing application code, create a Supabase project and design the data shape.

Open [Supabase](https://supabase.com/) and create a free project.

For the MVP, one table is enough:

### `applications` Table

| Column | Type | Description |
|---|---|---|
| `id` | uuid | Primary key, auto-generated |
| `user_id` | uuid | Links to the logged-in user |
| `company` | text | Example: `Google` |
| `role` | text | Example: `Frontend Engineer` |
| `status` | text | `applied`, `in_progress`, `rejected`, or `selected` |
| `email_thread_id` | text | Gmail message/thread ID used to avoid processing the same email repeatedly |
| `source_snippet` | text | Email subject/snippet that led to the classification |
| `last_updated` | timestamp | When the status was last changed |
| `created_at` | timestamp | Defaults to `now()` |

For an MVP, you can create the table using the Supabase Table Editor.

### Why This Step Matters

Once this table exists, manually insert 2–3 fake rows through Supabase.

You can then build the frontend against real database data even before Gmail integration is complete.

This also allows frontend and backend development to progress independently.

---

## Step 2 — Authentication (Google OAuth)

Google OAuth is one of the more important setup steps, but Supabase can handle most of the authentication flow.

### 1. Create a Google Cloud Project

Go to [Google Cloud Console](https://console.cloud.google.com/) and create a new project.

### 2. Enable Gmail API

Go to:

**APIs & Services → Library → Gmail API → Enable**

### 3. Configure OAuth Consent Screen

Go to:

**APIs & Services → OAuth consent screen**

Configure:

- User type: **External**
- Add your application name
- Add your email address
- Add the required Gmail read-only scope
- Add your own Gmail account under **Test users**

For a personal development project, adding yourself as a test user is sufficient while the app remains in testing.

### 4. Create OAuth Client ID

Go to:

**APIs & Services → Credentials → Create Credentials → OAuth Client ID**

Choose:

**Application type: Web application**

Add your local development redirect URI as required by your Supabase OAuth configuration.

> Do not commit the Google Client Secret to GitHub. Store secrets in environment variables or the appropriate Supabase/Vercel secret configuration.

### How Authentication Connects to Supabase

Supabase provides built-in Google OAuth support.

After configuring Google as an authentication provider in Supabase, your frontend can initiate login using:

```javascript
supabase.auth.signInWithOAuth({
  provider: "google"
});
```

Supabase handles the OAuth redirect, token exchange, and session management.

### Test Authentication in Isolation

Before building the dashboard:

1. Create a simple **Sign in with Google** button.
2. Complete the Google login flow.
3. Confirm that the authenticated user's information is available.
4. Check the browser console or Supabase session.
5. Only move forward once authentication works.

---

## Step 3 — Backend Logic

You don't need a traditional always-running backend server such as Express for this project.

Use one of:

- **Supabase Edge Functions**
- **Vercel Serverless Functions**

The backend should keep Google API credentials and other sensitive operations away from the frontend.

### Backend Workflow

The backend function performs three main tasks:

#### 1. Fetch Emails

Call the Gmail API and retrieve relevant emails.

A possible Gmail query is:

```text
category:primary newer_than:90d
```

You can later add keywords and sender/domain filters to improve results.

#### 2. Classify Emails

Start with rule-based classification:

- Sender/domain matching
- Subject keyword matching
- Email body keyword matching

Only use an LLM API for ambiguous cases.

Example statuses:

```text
applied
in_progress
rejected
selected
```

#### 3. Write to Supabase

Insert new job applications or update existing applications in the `applications` table.

Use `email_thread_id` to prevent duplicate processing.

### Build and Test These Separately

#### Email Fetch Test

Write a small function that:

1. Fetches 5 emails.
2. Extracts their subjects.
3. Prints them to the console.

#### Classification Test

Create a function that accepts:

```text
sender + subject + snippet
```

and returns a predicted status.

Test it against around 10 real example emails.

#### Supabase Insert Test

Create a function that inserts a fake application into Supabase.

Only after all three pieces work independently should you connect them into one backend workflow.

---

## Step 4 — Frontend (React + Tailwind)

Now build the UI.

### Recommended Folder Structure

```text
job-tracker/
├── src/
│   ├── components/
│   │   ├── ApplicationCard.jsx
│   │   ├── StatusColumn.jsx
│   │   ├── Dashboard.jsx
│   │   └── LoginButton.jsx
│   ├── lib/
│   │   └── supabaseClient.js
│   ├── hooks/
│   │   └── useApplications.js
│   ├── App.jsx
│   └── main.jsx
├── .env
├── .gitignore
├── package.json
└── tailwind.config.js
```

### Frontend Build Order

#### 1. `supabaseClient.js`

Create one Supabase client and export it for use throughout the application.

#### 2. `LoginButton.jsx`

Create the Google sign-in button and confirm authentication works.

#### 3. `useApplications.js`

Create a hook that retrieves rows from the `applications` table.

Test this using the fake rows created in Step 1.

#### 4. `ApplicationCard.jsx`

Display:

- Company
- Role
- Status

Do not worry about styling yet.

#### 5. `StatusColumn.jsx` and `Dashboard.jsx`

Group applications by status into a Kanban-style dashboard.

Example:

```text
Applied | In Progress | Selected | Rejected
```

#### 6. Style with Tailwind

Only after the application logic works, add styling and polish.

---

## Step 5 — Deployment

### 1. Push to GitHub

```bash
git add .
git commit -m "Initial job tracker setup"
git push
```

### 2. Deploy to Vercel

Go to [Vercel](https://vercel.com/), import the GitHub repository, and configure your environment variables.

Typical variables include:

```env
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

> Never commit `.env` files containing secrets.

### 3. Deploy

Vercel will provide a production URL such as:

```text
https://your-project.vercel.app
```

### 4. Update OAuth Configuration

After deployment, update the Google/Supabase OAuth configuration with the production redirect URL required by your authentication setup.

---

## Environment Variables

Create a `.env` file locally:

```env
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

Make sure `.env` is included in `.gitignore`:

```gitignore
.env
.env.local
.env.*.local
```

---

## Supabase Callback URL

The Supabase authentication callback URL currently used by the project is:

```text
https://thbxxzipjnwiwfkdqtnz.supabase.co/auth/v1/callback
```

Use the callback URL exactly where required by the Supabase/Google OAuth configuration.

---

## Security Note

A Google OAuth **client secret was included in the original project notes**. It has intentionally **not been included in this README**.

If that client secret has ever been shared publicly, committed to Git, or exposed anywhere outside a secure secret store:

1. Go to Google Cloud Console.
2. Rotate/regenerate the OAuth client secret.
3. Update the secret in the appropriate environment/configuration.
4. Remove the old secret from Git history if it was ever committed.
5. Never put OAuth client secrets directly in the README.

---

## Development Checklist

- [ ] Create React/Vite project
- [ ] Install dependencies
- [ ] Create Supabase project
- [ ] Create `applications` table
- [ ] Insert test application records
- [ ] Create Google Cloud project
- [ ] Enable Gmail API
- [ ] Configure Google OAuth
- [ ] Connect Google OAuth to Supabase
- [ ] Test Google login
- [ ] Create Gmail email-fetching function
- [ ] Create email classification logic
- [ ] Create Supabase insert/update function
- [ ] Connect backend workflow
- [ ] Create Supabase client
- [ ] Create application-fetching hook
- [ ] Build application card
- [ ] Build Kanban columns
- [ ] Build dashboard
- [ ] Add Tailwind styling
- [ ] Push project to GitHub
- [ ] Deploy to Vercel
- [ ] Configure production OAuth redirect
- [ ] Verify production deployment

---

## Suggested Architecture

```text
                    ┌──────────────────┐
                    │      Google      │
                    │   OAuth + Gmail  │
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │     Supabase     │
                    │      Auth        │
                    └────────┬─────────┘
                             │
                             ▼
┌──────────────┐     ┌──────────────────┐
│    Gmail     │────▶│ Backend Function │
│     API      │     │ Fetch + Classify │
└──────────────┘     └────────┬─────────┘
                              │
                              ▼
                    ┌──────────────────┐
                    │    Supabase      │
                    │   Applications   │
                    │      Table       │
                    └────────┬─────────┘
                             │
                             ▼
                    ┌──────────────────┐
                    │ React Dashboard  │
                    │  + Tailwind CSS  │
                    └──────────────────┘
```

---

## Development Philosophy

Each step should be a small, independently testable milestone.

Avoid building the entire application at once.

If something breaks, you should be able to identify the layer responsible:

```text
Database
   ↓
Authentication
   ↓
Backend
   ↓
Frontend
   ↓
Deployment
```

This approach prevents debugging multiple systems simultaneously.

---

## Rough Time Estimate

For a beginner working part-time:

| Step | Estimated Time |
|---|---|
| Step 0 — Project Setup | ~30 minutes |
| Step 1 — Database | ~1–2 hours |
| Step 2 — Authentication | ~2–4 hours |
| Step 3 — Backend | Several evenings |
| Step 4 — Frontend | ~1 weekend |
| Step 5 — Deployment | ~1 afternoon |

The email classification logic will likely require the most iteration because real job-related emails can have many different formats.
