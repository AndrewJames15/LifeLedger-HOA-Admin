# PayMongo dues checkout for the defense

Residents can pay a designated sample due through PayMongo's hosted checkout. LifeLedger checks the provider's payment confirmation, records the dues payment in the existing ledger, and issues a numbered test receipt. The app continues to support manual proof submission for other dues.

## Connect PayMongo test mode

1. In the staging Admin panel, prepare an unpaid sample charge for the verified demo resident. Find its UUID in the `hoa_charges` table.
2. From the PayMongo dashboard in test mode, register a webhook for `checkout_session.payment.paid` at `https://gwblgxlzlchwvdqpnqao.supabase.co/functions/v1/hoa-paymongo-checkout`.
3. Add these three values in **Supabase → Edge Functions → Secrets** for **Life Ledger Staging**.

   | Secret name | Value |
   | --- | --- |
   | `LIFELEDGER_PAYMONGO_TEST_CHARGE_ID` | UUID of the single sample charge |
   | `PAYMONGO_TEST_SECRET_KEY` | PayMongo test secret key beginning with `sk_test_` |
   | `PAYMONGO_TEST_WEBHOOK_SECRET` | Signing secret for the registered test webhook |

The Android app uses its regular Supabase public key. Keep the PayMongo credentials in Edge Function secrets.

## Rehearse payment

1. In the Resident app open **HOA → Charges & dues**. The configured sample charge shows **Pay with PayMongo (test)**.
2. Complete hosted checkout with a [PayMongo test card](https://docs.paymongo.com/docs/payment-acceptance-testing). Return to LifeLedger and tap **Check payment status** if the page still shows the checkout.
3. Open **Payment receipts** and download the PDF. The receipt starts with `TEST-HOA-` and shows the simulated amount. The same receipt is visible in the Admin billing ledger.
4. To abandon an unpaid checkout, use **Cancel test checkout**. The app checks with PayMongo before making the due available for payment again.

The payment service uses a verified webhook and a server-to-server status check. A repeat callback resolves to the first recorded receipt. A payment that differs from the stored dues amount or status is marked for review in the staging audit history.

To turn off the demo, close any outstanding test checkout and remove `LIFELEDGER_PAYMONGO_TEST_CHARGE_ID`. Keep the migration applied after using the feature so the ledger retains its receipts and checkout history.

The integration accepts test credentials on Life Ledger Staging. Live collections require a separate merchant and reconciliation setup with the HOA.

See [PayMongo Hosted Checkout](https://docs.paymongo.com/docs/payment-channels-hosted-checkout), [PayMongo webhook verification](https://docs.paymongo.com/docs/developer-tools-webhook-setup-management), and [Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets).
