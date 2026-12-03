# URL Disco scoring model

**Model ID:** UD-2026.1

This is what `site/src/score.js` does. If the two ever disagree, the code is right and this page is a bug.

The score is out of 100 and only uses facts anyone can see from outside: the site's home page, its DNS, its email records and its security.txt. It isn't a full security review, and a low score doesn't mean a site has a vulnerability.

## Parts

| Part | Points | How it's earned |
|---|:-:|---|
| Security headers | 50 | HeaderCheck's scoring model SCM-2026.1 ([headercheck/docs/scoring-models.md](https://github.com/yvon-l/headercheck/blob/main/docs/scoring-models.md)): six headers, weights 4/4/3/1/1/1, a header passes only if its value protects something. Its percentage, halved and rounded. |
| http:// sent to https:// | 10 | Asking for `http://<site>/` ends up at an https address within three redirects. |
| Email can't easily be faked | 20 | DMARC policy that applies to the domain: `reject` 15, `quarantine` 10, `none` 3, none at all 0. Plus SPF ending in `-all` 5, or `~all` 3. |
| Signed name lookups | 10 | Cloudflare's public resolver validates the site's address with DNSSEC (the AD flag). |
| security.txt | 10 | securitytxt's RFC 9116 checks: "Set up correctly" 10, "Works, with gaps" 5, anything else 0. |

## Verdicts

| Score | Verdict |
|---|---|
| 85 and up | Floor's full |
| 60 to 84 | Half a floor |
| under 60 | Empty floor |

## Sites we couldn't hear

If the home page doesn't answer over https with a trusted certificate, answers with an error, or turns our visit away (a 403 or a bot check), there's no score. Those sites are never ranked on the chart, because we'd be grading a block page, not the site.

## What's only for fun

How long the site took to answer sets the tempo and the echo. It never changes the score.
