# Privacy and vulnerability reporting

Investment Cockpit is a local, single-user application. It has no public login or tenant authentication. Do not expose the HTTP listener to a network, proxy it to the internet or share the workspace with untrusted users.

Keep local keys, database volumes, statements, review evidence, model responses and exports private. A local database backup can contain the complete ledger. Ignore rules and automated scans are supplemental checks. Inspect every public change manually.

For a suspected vulnerability, use GitHub's private security reporting option under the repository's Security tab when available. If unavailable, open an issue asking the maintainer for a private channel without disclosing details. Never submit credentials, user data or a working copy of a ledger.
