# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 3.0.x   | Yes                |
| < 3.0   | No                 |

## Security Architecture

OpenGravity is designed to operate strictly on the local loopback interface (`127.0.0.1`):

1. **Loopback-Only Binding**: Both the WebSocket relay (`127.0.0.1:9223`) and HTTP gateway (`127.0.0.1:9224`) bind exclusively to `127.0.0.1` and are not exposed to LAN or WAN interfaces.
2. **Strict Origin Validation**: The HTTP API validates the `Origin` header via `isTrustedOrigin()` and rejects requests originating from external web pages (`http://` or `https://` outside `localhost` / `127.0.0.1`) with `403 Forbidden`.
3. **Optional Bearer Token Authentication**: Set the `OPENGRAVITY_TOKEN` environment variable before starting the server to require `Authorization: Bearer <token>` on all HTTP endpoints.
4. **Restricted Origin Blocklist**: Script execution (`EXECUTE_SCRIPT`) and automated form filling (`AUTOFILL_FORM`) are blocked on browser internal pages (`chrome://`, `edge://`) and sensitive password-manager domains (`1password.com`, `bitwarden.com`, `lastpass.com`, `dashlane.com`).
5. **Destructive Action Approval Gate**: Passing `confirmDestructive: true` to `CLICK_ELEMENT` prompts the human user with an in-page **Allow / Block** banner when the target control matches destructive patterns.

## Reporting a Vulnerability

If you discover a security vulnerability in OpenGravity, please report it privately via GitHub Security Advisories on the repository rather than opening a public issue.
