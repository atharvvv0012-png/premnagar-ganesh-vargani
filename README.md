# Premnagar Ganesh Vargani App — Full Stack v1.0

A working frontend + backend prototype for a Ganesh Utsav Mandal.

## Included
- Marathi / English language selection
- Admin login
- Member login with generated Member ID + PIN
- Member dashboard
- Admin dashboard
- Member management
- Vargani contribution tracking
- Expense tracking
- Mandal QR upload
- Payment submission with UPI reference / UTR
- Admin payment verification
- Automatic Vargani totals after verification
- Notification center
- Writing/notes space
- Calculator
- Local JSON database (no external database dependency)

## Run
Requires Node.js 18+.

```bash
npm start
```

Then open:
http://localhost:3000

Demo Admin PIN:
`1234`

## Real automatic UPI verification
A QR image by itself cannot notify an app that money arrived. For production, connect your UPI/payment provider to:

POST /api/payments/webhook

Header:
`x-webhook-secret: YOUR_SECRET`

JSON:
```json
{
  "reference": "UPI_TRANSACTION_ID",
  "amount": 500,
  "memberId": "PMR-1234"
}
```

Set:
`PAYMENT_WEBHOOK_SECRET=YOUR_SECRET`

The webhook will create/verify the contribution automatically.

## Production hardening still recommended
- HTTPS behind a reverse proxy
- Strong admin authentication instead of demo PIN
- Proper database such as PostgreSQL
- Encrypted secrets
- Rate limiting
- Audit logs
- Provider-specific UPI webhook signature verification
- Backups
- Role/permission review

The supplied app is designed to be runnable and functional locally; payment-provider integration requires the mandal's actual provider credentials/webhook.
