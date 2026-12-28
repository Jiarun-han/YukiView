# Privacy and vulnerability reporting

YukiView is a local, single-user application. It has no public login or tenant authentication. Do not expose the HTTP listener to a network, proxy it to the internet or share the workspace with untrusted users.

Keep local keys, database volumes, statements, review evidence, model responses and exports private. A local database backup can contain the complete ledger. Ignore rules and automated scans are supplemental checks. Inspect every public change manually.

An optional historical lookup sends a symbol or date range to public data providers. Company feeds and news excerpts are untrusted content. The separate, billable single-trade review sends relative position changes and public excerpts to DeepSeek. The combination may identify the issuer or reveal trading characteristics. No execution price, share count, account ID or journal text is included. The database may hold model replies, including rejected text retained for local rechecking, and the inputs used for generation. Keep the issuer configuration and review database outside public artifacts.

Optional DeepSeek ledger coaching sends a restricted set of personal trading metrics when you generate a review or confirm a two-call regression. Regression uses the same restricted metric format. Source answers, ratings, rule results and evidence-worker inputs stay local. Protect database backups because they include these records. Review the payload before sending. The Windows native server stores a DPAPI-protected key under the current user. Other programs running as this user could also use that key. Anyone with access to the local workspace can initiate billable requests. Remove unused credentials in **Manage key** and rotate any exposed key with the provider. Never put secrets in chat, screenshots or the checkout.

For a suspected vulnerability, use GitHub's private security reporting option under the repository's Security tab when available. If unavailable, open an issue asking the maintainer for a private channel without disclosing details. Never submit credentials, user data or a working copy of a ledger.
