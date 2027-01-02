# Local Email Testing (Connect Mail V2)

HostQubix Connect includes a **native multi-mailbox Node.js local email system** inspired by modern webmail and Mailpit — with zero separate Mailpit binary, Go runtime, Docker container, or external email server required.

> **Important distinction:** Connect Mail is a **local development SMTP capture and multi-mailbox webmail system**, not a production internet email hosting server (no public MX records, no IMAP/POP3 daemon, and no open relay).

## Dedicated Navigation & Routes

Connect Mail has its own top-level **Email** group in the main Connect sidebar (no nested sidebar):

- `/email` — Email Overview (SMTP status, mailbox/message/storage metrics, quick actions, recent activity)
- `/email/messages` — All Messages across every mailbox and domain
- `/email/messages/[deliveryId]` — Dedicated message detail view (sandboxed HTML, plain text, headers, envelope, source, raw MIME, attachments, analysis)
- `/email/mailboxes` — Create & manage independent local email inboxes
- `/email/mailboxes/[mailboxId]` — Full-width single mailbox inbox (`Inbox`, `Unread`, `Starred`, `Archived`, `Trash`)
- `/email/domains` — Local `.test` email domains & aliases
- `/email/testing` — Test email composer, chaos simulation, and framework snippets
- `/email/settings` — SMTP listener, TLS, authentication, routing policy, retention, and optional external relay
- `/email/logs` — SMTP sessions, routing events, and diagnostics

Legacy `/devtools/mail` automatically redirects to `/email`.

## Multi-Mailbox Routing

All mailboxes share Connect's single managed SMTP capture server (`127.0.0.1:1025`). Incoming `RCPT TO` addresses are resolved in order:

1. Direct active mailbox match (e.g., `support@hostqubix.test`)
2. Active alias match (e.g., `help@hostqubix.test` → `support@hostqubix.test`)
3. Domain unknown-recipient policy (`capture_all` → built-in `Unassigned` mailbox, `catch_all` → configured catch-all mailbox, or `strict` → `550 5.1.1 Unknown recipient`)
4. Optional auto-create mailbox (disabled by default)

A message sent to multiple recipients stores its raw `.eml` and attachments **once**, while creating independent `mail_deliveries` rows with separate read/unread, starred, archived, trash, and tag states per mailbox. Shared files are only removed once zero deliveries reference them.

## Clearing Captured Emails

To clear captured emails, deliveries, attachments, and SMTP logs while **keeping** your domains, mailboxes, aliases, and SMTP settings intact:

```bash
connect clear --only mail --yes
```

Or run `connect clear` / `npm run clear` for the interactive multi-select checklist.

## CLI Reference

See [Mail CLI Reference](/cli/mail) for `connect mail domain`, `connect mail mailbox`, `connect mail alias`, `connect mail messages`, `connect mail logs`, and `connect mail test`.
