# Security

URL Disco is a static page plus one Cloudflare Worker route, `/api/scan`. It has no account, no database, no analytics and no cookies.

## Reporting a problem

Please don't open a public issue for a security or privacy problem. Use GitHub's private reporting on this repository instead. Include what you did and what happened.

## What counts

- Any way to make the scanner request something other than the named site's home page (https and http), its security.txt, or Cloudflare's public DNS, including through redirects
- Any way to reach a private, internal or local address through the scanner
- Anything from a checked site shown as HTML or run as code, instead of plain text
- The Worker storing or logging the names people check, or sending them anywhere else
- A score that doesn't match docs/scoring.md
