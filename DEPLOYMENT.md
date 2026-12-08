# HOA Admin capstone deployment

Use the Life Ledger Staging project and the North Fields Executive Village accounts approved for the defense. Admin sign-in requires both active HOA membership and the enrolled authenticator code.

## Build an upload folder

In PowerShell from the HOA Admin repository, enter the public publishable key from the staging project's **API Keys** page. The packaging command reads it from your terminal session and writes it into the generated browser configuration.

```powershell
$env:LIFELEDGER_SUPABASE_PUBLISHABLE_KEY = Read-Host 'Paste the staging publishable key'
node .\scripts\prepare-defense.mjs
Compress-Archive -Path .\dist\defense\* -DestinationPath .\LifeLedger-HOA-Admin-Defense.zip
```

Use a fresh output path when preparing another release, for example `node .\scripts\prepare-defense.mjs .\dist\defense-rehearsal-2`. The folder contains the site files and a `version.json` with the source commit. Keep any secret or service-role keys in Supabase.

## Use the hosted site

Use the private hosted copy for your own rehearsal. For an independent HTTPS address, upload the generated ZIP through Cloudflare Pages **Direct Upload**. The upload must have `index.html` and `config.js` at its root. Open `/version.json` on the deployed site to check the revision.

Email and password with your enrolled TOTP authenticator are the quickest rehearsal path. To use Google sign-in or password-reset links, add the exact hosted site URL, including its trailing slash, under **Supabase → Authentication → URL Configuration → Redirect URLs**. See [Google sign-in setup](GOOGLE_OAUTH_SETUP.md) and the [Supabase redirect guide](https://supabase.com/docs/guides/auth/redirect-urls).

## Run a local backup

Extract the ZIP or use the output folder directly. With Python installed, serve the generated Admin files on your defense laptop.

```powershell
py -m http.server 8080 --bind 127.0.0.1 --directory .\dist\defense
```

Open `http://127.0.0.1:8080/`. The local and hosted copies both need network access to Supabase and the pinned browser libraries.

## Run from the repository

Create `config.js` from `config.example.js` and use the Staging Supabase project URL and publishable key. Run the local server from PowerShell.

```powershell
py .\scripts\serve-local.py
```

Open `http://127.0.0.1:8080/`. This server uses the correct JavaScript content type on Windows and serves the files from the current checkout.

## Rehearse the role handoffs

| Role | Show the panel |
| --- | --- |
| Admin | Sign in with the authenticator and open a facility, resident, or payment record. Confirm an approved payment has a receipt number. |
| Resident | Open facility availability, generate a visitor QR, and download a verified dues PDF. |
| Guard | Claim a staging invitation for the guard's confirmed email, then use **Scan** to record visitor entry and **Inside** to record departure. |

Use prepared test records and proof files throughout the demo. In **Staff**, create the guard invitation for a confirmed test account if staging has no active Guard yet. Keep the Admin authenticator and the two Android role sessions ready before the presentation.

## Apply the operations release

Apply migrations 074 and 075 after the Community migrations through 073. Deploy the updated `property-photo-upload` and `secure-upload-scan` functions with their shared image-processing dependency. The worker setup guide covers the trusted scanner gateway and worker credentials. The existing storage policies keep photos in private quarantine until processing and scan checks succeed.

To roll back this release, switch the applications to the previous staging build and restore the previous photo endpoint. Run the rollback SQL files in order 075, then 074. Work-order events and election certification records remain available for reapplication.
