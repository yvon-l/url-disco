# URL Disco

Every website has a groove. Type a site and URL Disco presses it as a disco record: its name lookup, its trip across the world, its encryption, its email and the security headers it sends each play a part. Secure sites fill the dance floor. Sloppy ones leave it half empty. Then the remix booth shows exactly what to add, in its safest form.

## What it checks

Only what anyone can see from outside. Scored out of 100 with model UD-2026.1 ([docs/scoring.md](docs/scoring.md)):

- **Security headers** (50), with the rules and weights of [HeaderCheck](https://github.com/yvon-l/headercheck)
- **http:// sent to https://** (10)
- **Email protection** (20): DMARC policy and SPF, using code from [mailcheck](https://github.com/yvon-l/mailcheck)
- **DNSSEC** (10)
- **security.txt** (10), checked against RFC 9116 with code from [securitytxt](https://github.com/yvon-l/securitytxt)

## The Top 40

`data/sites.json` lists well-known EU and US company sites. A scheduled Worker run every two minutes checks the three sites whose saved check is oldest, but only once it's a week old, so each site gets one ordinary visit a week. The checks are kept in one Workers KV value and ranked when `/api/chart` is asked for. Only the best are shown, and sites that turned our visit away are never ranked.

## How it's built

- `site/`: plain HTML, CSS and ES modules, no build step. Music is generated live with the Web Audio API.
- `worker/`: one route, `GET /api/scan?domain=`. It fetches only the named site's home page (https and http), its security.txt and Cloudflare's public DNS. Every redirect is re-checked against private and local addresses. Nothing is stored or logged; results are cached for ten minutes.
- `tests/`: `npm test`. `node tests/serve.mjs` previews the site locally.

## License

MIT. Fonts: Syne and IBM Plex Sans, SIL Open Font License.
