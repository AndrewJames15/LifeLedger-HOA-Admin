# LifeLedger SMS OTP setup

The web Admin portal and Android HOA portal now support SMS sign-in and authenticated phone verification through Supabase Auth.

## Supabase configuration

1. Open the Life Ledger Staging project.
2. Go to Authentication, then Providers, then Phone.
3. Enable Phone authentication.
4. Configure one SMS provider supported by the project and enter its provider credentials.
5. Save the provider settings and confirm that the phone provider is active.
6. Keep rate limits and message templates enabled.

The application uses international phone numbers in E.164 format, for example `+639171234567`.

## Account setup

1. Sign in with the existing email/password or Google account.
2. Open Account security.
3. Enter the phone number.
4. Choose Send SMS code.
5. Enter the six-digit code.
6. Choose Verify phone number.
7. Use the verified number from the SMS sign-in section on the next login.

SMS login uses `shouldCreateUser: false`, so an unknown phone number cannot create an account from a login screen.

## Verification checklist

- Existing account receives an SMS code.
- Correct code creates a session.
- Incorrect or expired codes show an error.
- Unknown phone numbers do not create accounts.
- A verified phone is displayed in Account security.
- Admin and Android flows use the same E.164 validation.
