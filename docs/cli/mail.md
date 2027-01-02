# Mail CLI (`connect mail`)

Manage HostQubix Connect's native multi-mailbox local SMTP capture server from the terminal.

```bash
# Service lifecycle & status
connect mail status
connect mail start
connect mail stop
connect mail restart
connect mail config
connect mail logs
connect mail doctor

# Local domains
connect mail domain list
connect mail domain create acme.test
connect mail domain delete acme.test

# Mailboxes
connect mail mailbox list
connect mail mailbox create support@acme.test --name "Support Team"
connect mail mailbox show support@acme.test
connect mail mailbox clear support@acme.test
connect mail mailbox delete support@acme.test

# Aliases
connect mail alias list
connect mail alias create help@acme.test support@acme.test
connect mail alias delete help@acme.test

# Messages & testing
connect mail messages list
connect mail messages show <id>
connect mail messages delete <id>
connect mail test --kind multipart --to support@acme.test
```

All commands support `--json` for machine-readable output and `--yes` to skip confirmation prompts.
