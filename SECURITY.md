# Security policy

## Report a security concern privately

Contact the maintainer, Rishi Sharma, at [i.rishisharma2007@gmail.com](mailto:i.rishisharma2007@gmail.com?subject=Studio%20Archive%20security%20report) with the subject **Studio Archive security report**. This is the maintainer contact listed in the [Code of Conduct](CODE_OF_CONDUCT.md).

Do not open a public issue, discussion or pull request containing sensitive details. Include the affected feature, approximate time and time zone, expected behavior, observed behavior, and a minimal reproduction using your own test data. Redact passwords, session headers, buyer receipts, signed URLs, private images, payment details and personal information.

Stop if you encounter someone else's private data. Do not download it, alter it or test against other accounts. Avoid high-volume testing on the live service. Please coordinate disclosure with the maintainer. Security fixes target the current `main` branch. Older snapshots have no separate maintenance track.

For an artwork credit dispute, use the [studio contact form](https://lily-sketchbooks.i-rishisharma2007.workers.dev/#/commissions) and include the public image ID or verification link.

## What the service protects

| Area | Controls and limits |
| --- | --- |
| Studio | Signed two-hour sessions. The main administrator manages all books. The assigned account manages LILY only. Closing a tab clears tab storage but does not revoke a copied token. Use Sign out. |
| Private books | The Worker checks access before serving private book data and media. Locked preview links expire with their issuing session. Treat these links as confidential. |
| Public work | Published previews, public comments and registry metadata can be seen by visitors. Watermarks, tiled canvases and focus hiding cannot prevent all capture or recover earlier copies. |
| Uploads | New pages carry a permanent artist credit. Private records retain account IDs, timestamps and fingerprints. They are evidence of processing, not proof of copyright. |
| Abuse prevention | Turnstile checks hostname and action on the server for sign-in, recovery and public submissions. Rate limits apply to selected reads, submissions, authentication and downloads. They cannot eliminate scraping. |
| Paid downloads | An active Premium pass, matching receipt, manual confirmation and the recorded file version are required. Protect the pass and browser receipt like credentials. |
| Monitoring | Main Studio shows recent alerts for failed checks, rate limits, recovery and session revocation. Repeated event types are grouped into five-minute windows. The panel refreshes while open. It does not send email alerts. |

## Credentials and deployment

Use separate values for each environment and account. Configure these as Cloudflare Worker secrets.

| Secret | Purpose |
| --- | --- |
| `ADMIN_TOKEN` | Main Studio password and recovery confirmation |
| `LILY_STUDIO_PASSWORD` | Password for the assigned LILY account |
| `SIGNING_SECRET` | High-entropy signing material for Studio sessions and private previews |
| `TURNSTILE_SECRET` | Server-side validation for the configured Turnstile widget |

The client Turnstile site key and public registry identifiers are public by design. The secret key must stay on the Worker. Keep both R2 buckets private, disable public bucket domains and restrict Cloudflare administrative access. Never commit local environment files, production exports, cloud credentials or backups. The repository's automated tests use mock credentials.

## Suspected compromise

1. From a trusted device, open **Studio → Security & recovery → Sign out all devices**. This invalidates existing Studio sessions, including the caller, and their locked preview links.
2. Rotate the affected Worker secrets through Cloudflare. A password change by itself does not revoke every issued session. If sign-in is unavailable or the signing secret was exposed, replace the signing secret and verify the deployment.
3. Review security alerts, Cloudflare logs, recent uploads, visibility changes and offer decisions. Preserve timestamps and redacted evidence. Revoke affected Premium passes where appropriate.
4. Check access again as a visitor, an assigned editor and the administrator. If a secret entered Git history, rotate it immediately and coordinate history cleanup separately.

## Backup and recovery

The scheduled Worker builds a daily UTC backup in batches. A date is available for recovery only when its manifest is complete. The backup bucket has a separate 31-day lifecycle rule on `retained/`. Recreate that rule on new deployments.

- Included data covers the index, books, images, private inquiries, subscribers, offers, pass records, feedback and upload history.
- Exclusions include generated preview caches, session state, deployment assets and Worker secrets. Recover application code from Git and secrets from your secure configuration.
- File copies may span several minutes. A backup is not an atomic database snapshot. Both buckets are in one Cloudflare account, so account-wide loss remains a risk.

For a single file, open **Studio → Security & recovery**, select the date and exact object key, and review the consequences. Confirm with the main password and Turnstile. Recovery checks the saved version and size, preserves an existing file under `retained/before-restore/`, and rejects concurrent edits. The page reloads after success.

For a larger incident, restrict public access first. Compare the dated manifest under `retained/manifests/` with `retained/files/YYYY-MM-DD/`. Restore related media before page lists and reconcile lock records before publishing the index. Preserve HTTP and custom metadata. Review restored pass revocations, offer decisions and data removal requests before reopening. Test recovery with synthetic files in an isolated environment.