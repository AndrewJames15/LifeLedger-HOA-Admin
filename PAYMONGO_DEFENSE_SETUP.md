# PayMongo dues checkout for the defense

Residents can pay a designated sample due or an eligible facility reservation fee through PayMongo’s hosted test checkout. LifeLedger verifies the provider confirmation before recording the payment.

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

## Rehearse a facility reservation

Apply the `facility_payment_and_cancellation` migration before deploying the updated `hoa-paymongo-checkout` function and installing the matching Android update. Facility checkout uses the same test key and webhook as dues.

1. Sign in as an active resident in Staging. Open **HOA → Facility bookings**, choose a fee-bearing facility and dates, then tap **Continue to payment**. Choose **PayMongo (test)** under **Payment method** and open checkout.
2. Complete the test payment, then return to the app and use **Check payment status** if checkout is still open. Look for the verified payment reference under **My Reservations** and the fee entry in **Payment receipts**.
3. Open **Resident services & facilities → Facility reservation approvals** as an administrator. Check the payment reference and review the reservation. Late or mismatched payments appear under **PayMongo facility payments needing review**.

A household can hold one unpaid reservation for the same facility at a time. After cancelling, the household can book that facility again after 30 minutes. Close any open PayMongo checkout before releasing reserved dates or choosing a manual payment method.

To turn off the dues demo, close any outstanding dues checkout and remove `LIFELEDGER_PAYMONGO_TEST_CHARGE_ID`. To disable all test checkouts, close outstanding checkouts and remove the PayMongo test key. Keep the migrations so the records remain available.

The integration accepts test credentials on Life Ledger Staging. Live collections require a separate merchant and reconciliation setup with the HOA.

See [PayMongo Hosted Checkout](https://docs.paymongo.com/docs/payment-channels-hosted-checkout), [PayMongo webhook verification](https://docs.paymongo.com/docs/developer-tools-webhook-setup-management), and [Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets).
