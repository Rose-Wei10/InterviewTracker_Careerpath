# Gmail job email review

Careerpath uses its existing Clerk login and a separate Google OAuth connection. Select a mailbox in Google. Careerpath completes the callback automatically. Existing accounts default to the Careerpath label. Opt in per mailbox to search recruiting phrases and sender signals across the last 30 days. Reconnecting resets discovery to label-only. Review each suggestion before linking or changing an application.

The signed-in workspace checks on open and every 15 minutes while active. The daily Vercel job at 15:00 UTC requires a random server-only CRON_SECRET. Configure it in the backend before deployment. Missing or incorrect bearer credentials return 401. Check scheduled execution duration before expanding beyond personal use. Google Testing grants can expire after seven days. Verify restricted-scope eligibility before publishing or enabling hosted discovery. Never rotate the encryption key without a migration.

The queue stores sender, subject, received date and review metadata. Google grants read-only access to the whole mailbox, and Careerpath limits default import to the label. Application links, status changes and calendar events require separate user actions. Disconnecting revokes Google access and retains review history and message IDs so a later reconnect can skip duplicates.

## Setup for a private preview

1. Create a Google Cloud OAuth web client, enable the Gmail API, and configure the OAuth consent screen. For external Testing mode, add your Gmail address as a test user. Google can expire Gmail refresh tokens after seven days in this mode.
2. Add the exact frontend URL ending in `/email-updates` as an authorized redirect URI. Use the local frontend URL for local testing and the selected preview URL for a hosted preview.
3. Set `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI` and `GMAIL_ENCRYPTION_KEY` in the backend environment. Generate the key with `openssl rand -hex 32` and store the result as a secret. Changing it invalidates stored connections. Keep the key stable between deployments.
4. Apply the additive Prisma migration to the preview database, then deploy the API and frontend. Verify a labeled synthetic email, an unlabeled control, a timeline entry, and the existing event form before connecting real recruiting mail.

Gmail read-only is a restricted scope. Review Google's [verification exceptions](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) before a hosted rollout and confirm eligibility for personal use before enabling it. The integration needs no AWS service or background worker.

## Automatic labeling guidance

Email updates includes two filter recipes: one exact recruiting sender, or that sender plus recruiting phrases. Preview the copied search in the connected Gmail account before creating a filter. Choose **Apply the label → Careerpath**; applying to existing conversations is optional. Replies must independently match the criteria. This helper does not modify Gmail settings or expand OAuth scopes. The 30-day import window also applies to automatic sync.
