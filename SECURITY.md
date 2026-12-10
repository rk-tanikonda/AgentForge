# Security policy

## Supported scope

AgentForge 0.1 is a self-hosted reliability lab intended for controlled test environments and sandbox tools. Production mutation calls are denied. The simulator exercises a rejection path using synthetic data.

- Use the documented single-writer deployment with HTTPS and private database access.
- Treat tool I/O and trace exports as sensitive. Redaction sanitizes common credential keys and token formats. Use test data and restrict access to exported results.
- Configure named stdio profiles only for binaries and arguments controlled by the operator. Run third-party processes with OS-level confinement appropriate for the host.
- Configure read-only credentials upstream and explicitly declare verified read-only tools. MCP annotations are metadata supplied by the server.
- Use a distinct encryption key for each deployment and back it up separately. A backup containing ciphertext is still sensitive data.
- Keep the model base URLs operator controlled. Sending evidence to a configured external provider is a data disclosure to that provider.
- Set registration and demo exposure at deployment. Public deployments need external login and traffic controls suited to their threat model.

## Report an issue privately

Use a private security advisory on the repository host when one is available. Include the AgentForge revision, affected workflow, expected boundary, and a sanitized description. Keep credentials, workspace data, and other users' information out of reports and public issues.

## Public browser lab

The hosted lab uses a static deployment. The browser worker can run only the bundled synthetic cases with the deterministic simulator. It does not call the full application's API, invoke a hosted model, or take live tool credentials. The publishing script builds a separate static output directory and sends only generated web assets and synthetic fixtures. Browser results remain on that device until the visitor exports them.

Before publishing the repository, run `scripts/check-publish.sh`. This checks Git-visible files for common credential formats and excludes local state, provider configuration, and deployment metadata. Review the intended Git diff as well.


## User-provided build evidence

The diagnosis workbench reads local files in the browser. It extracts selected text entries from bounded ZIP files and never writes an archive entry to disk. It ignores common credential paths and excludes personal investigation data from browser storage. Only built-in challenge progress is saved on the device. The report renders text as data. It does not execute uploaded code or send the repository to a model provider.
