# LifeLedger HOA Admin — Google sign-in and appearance setup

## Architecture and security

This admin website is a **static HTML/CSS/vanilla JavaScript ES-module** application. It uses **Supabase Auth**, Supabase/PostgreSQL RPC and **database Row Level Security**. `hoa-admin/main.js` imports `@supabase/supabase-js` directly; there is no Next.js, Firebase or custom OAuth server. The mobile Expo app is separate and unchanged.

The existing **email/password**, staff invitation, TOTP MFA and membership policies remain in force. Google is an **authentication provider only**, **not an administrator provisioning mechanism**. Access to this website requires an existing, active `admin`, `secretary` membership or an authorized Election Committee appointment. This is checked after every sign-in; backend RLS and Supabase MFA enforce privileges. Unauthorized Google identities are signed out and shown **“This account does not have admin access”**.

## One-time setup: Google Cloud and Supabase

1. In [Google Cloud Console](https://console.cloud.google.com/), create/select a project. Configure **Google Auth Platform / OAuth consent screen** and the required audiences/test users or publishing settings.
2. Create an **OAuth 2.0 Client ID**, application type **Web application**.
3. In Google's **Authorized redirect URIs**, add the exact **Supabase callback URI**:
   `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`
   Use the callback shown in Supabase's Google provider settings for your project. The URI is **not** the `hoa-admin` website URL.
4. Copy the Google **Client ID** and **Client Secret** into **Supabase Dashboard → Authentication → Sign In / Providers → Google**. Enable Google. **The Google client secret must never be copied to `config.js`, `.env.example`, the Expo app, or client-side source.**
5. In **Supabase → Authentication → URL Configuration**, set your deployed website's Site URL, and add allowed application redirect URLs:
   - `http://localhost:8080/` (local testing with `python -m http.server 8080` inside `hoa-admin`)
   - `https://YOUR_HOST/` (replace with your actual HTTPS admin URL)
   The browser's `signInWithOAuth` uses the admin application's origin/path as `redirectTo`. Register **exact** production URLs rather than broad wildcards.
6. Copy `hoa-admin/config.example.js` to `hoa-admin/config.js`, adding **only** the public Supabase project URL and **publishable/anon key**. `.env.example` documents optional deployment-time environment variable names. Static JS cannot read `.env` automatically; use your host's environment injection if desired. **Never expose a service-role/secret key.**
7. Ensure the already-approved admin account has a **confirmed email** and **active membership** in `public.hoa_memberships`, provisioned by the existing trusted bootstrap (once only). For example, the bootstrap for **Northfields Executive Village** must be run by a trusted database administrator. A Google login alone must not create an admin membership.
8. Make sure **Supabase TOTP MFA** is enabled. The HOA's existing AAL2 requirement applies to Google accounts as well as email/password accounts.

## Existing email account + Google sign-in

Supabase can **automatically link verified identities with the same email** into the same Auth user; see [Supabase identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking). Only a real linked `auth.users.id` with an active HOA role can enter the admin portal. If linking is not possible, sign in with the approved method and follow Supabase's authenticated identity-linking guidance; never assign a new membership solely because the email matches. New Google accounts can exist in Supabase Auth but do not receive HOA access.

## Google login troubleshooting

- **“This account does not have admin access”**: Google authenticated an account without an existing authorized HOA website role; sign in to the correct approved account. Do not auto-promote it.
- **Consent canceled**: retry login. Redirect flow avoids popup blockers/closed-popup errors entirely.
- **Redirect URI mismatch**: Google Cloud must use the Supabase callback URI, while Supabase URL Configuration must allow the admin website redirect URL.
- **Account link conflict**: verify email status and provider identities in Supabase; use authenticated identity linking, not a browser-side role assignment.
- **Session expired / revoked**: sign in again; the site re-checks the current Auth user and MFA before loading protected sections.
- **Connection failure**: retry when online. The Google button shows an error if initiating OAuth fails.
- **Sign out**: `supabase.auth.signOut({scope:'global'})` revokes refresh sessions and removes the current local Supabase session; Google itself remains signed in to the user's Google account, so an OAuth chooser may still remember it.

## Test matrix before pilot

| Test | Expected outcome |
|---|---|
| Existing admin password + MFA | Allowed, dashboard shown |
| Existing admin Google identity + MFA | Allowed if linked to the already-authorized Auth ID |
| New Google account without active HOA role | Denied and signed out |
| Secretary / appointed committee | Existing scoped permissions remain; MFA required |
| Rejected/canceled Google consent | Login page shows clear error |
| Expired session | Protected dashboard closes; reauthenticate |
| Wrong role / wrong subdivision | Server RLS rejects protected operations |
| Dark/Light/System | Theme persists across reloads; initial system theme before CSS paint |
| Keyboard | Tab, Enter, Space, Esc work; visible focus |
| Small screens | Collapsible section navigation, no document overflow |

**Testing limitations**: automated browser tests use a **mocked Supabase client**. Real Google OAuth, Google Cloud provider configuration, live RLS, admin memberships, MFA, and data-changing RPCs must be verified using separate authorized accounts in a staging Supabase project. No Google or Supabase secret is bundled.
