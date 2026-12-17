# Proxy error page references

Standalone Shadowcook pages for instance operators to copy directly from this repository
to their reverse proxy's local error-document directory. English is the default; German
copies are available in `de/`.

| HTTP status                 | English              | German                     |
| --------------------------- | -------------------- | -------------------------- |
| 500 — Internal Server Error | [500.html](500.html) | [de/500.html](de/500.html) |
| 502 — Bad Gateway           | [502.html](502.html) | [de/502.html](de/502.html) |
| 503 — Service Unavailable   | [503.html](503.html) | [de/503.html](de/503.html) |
| 504 — Gateway Timeout       | [504.html](504.html) | [de/504.html](de/504.html) |

Each HTML file is complete: inline CSS, system fonts, no JavaScript, no external assets,
and no application header or footer. Copy only the files you need; no build or generator
is required to use them. The homepage link assumes Shadowcook is available at `/` on the
same origin; adjust it if the proxy serves these pages on another hostname.

These references are not included in the application build, container image or deployment
archive. They are separate from the existing packaged `errors/50x.html` fallback.

Configure the proxy to serve the chosen local file with its original HTTP error status
and `Cache-Control: no-store`. Limit replacement to page/document requests; retain API
JSON errors. Verify that the error-file location is served locally and excluded from
catch-all upstream proxying. The existing [Apache integration guide](#apache-outage-fallback)
describes local error documents and selective interception; adapt its file mappings to
these per-status files. Test on staging before applying to a live instance.

A reachable proxy can serve these files when its upstream fails. If that proxy itself is
unreachable, an outer CDN such as Cloudflare controls the response.

## Maintaining the references

UI copy comes from `apps/web/src/i18n/proxy-errors.ts` and the existing error dictionaries.
The shared HTML/CSS template is in `scripts/generate-proxy-error-pages.mts`. To update all
committed reference files after editing their copy or template, run from the repo root:

```sh
node scripts/generate-proxy-error-pages.mts
```

The generator is a manual maintenance command; it is not part of a build or deployment.

## Reverse proxy examples

`apache.reverse-proxy-example.conf` proxies HTTPS traffic to the bundled web
listener. Enable Apache's `headers`, `proxy`, `proxy_http`, `rewrite`, and
`ssl` modules, replace the example hostname and certificate paths, then set
`PUBLIC_WEB_ORIGIN` to the same HTTPS origin in `.env`. The HTTPS virtual host
must forward `X-Forwarded-Proto`, `X-Forwarded-Port`, and `X-Forwarded-Host`.

`nginx.reverse-proxy-example.conf` is the equivalent Nginx configuration. Install it
inside Nginx's `http` context, replace the hostname and certificate paths, and set
`PUBLIC_WEB_ORIGIN` to the same HTTPS origin. Set the HTTP-01 challenge webroot to
the directory used by your ACME client. Use either the Apache or the Nginx example.
Both examples terminate HTTPS at the host proxy and forward to the loopback web listener.

### Optional custom landing website

Both examples contain disabled custom-landing rules. Run your own website at
`http://127.0.0.1:8080`, or replace this address in the commented directives.
Uncomment the two Apache directives or all three Nginx location blocks, following
the instructions in the configuration file. Keep Apache's custom rules before
its general Shadowcook rules. Validate with `apachectl configtest` or `nginx -t`
before reloading the chosen proxy.

The custom website receives exactly `/`, `/landing`, and `/landing/*` with paths
and query parameters preserved. It must serve those paths itself. For example,
`/landing/contact` stays `/landing/contact` upstream. Put its images, scripts, and
styles under `/landing/assets/` and use absolute asset URLs from the root page.
Link to `/explore` for cookbook discovery and optionally `/register` and `/login`.
All other paths continue to reach Shadowcook, including `/landing-kitchen`,
cookbook and recipe URLs, legal documents, authentication, API and MCP routes.
The `landing` cookbook slug is reserved. Existing installations must check for
slug collisions before enabling the custom website; do not rename existing cookbooks
without a migration plan. With the optional rules commented out, Shadowcook's
built-in landing page remains active.

### Forwarded headers and access logs

AI context URLs contain credentials: bootstrap tokens in `/api/ai-context/{token}`
and optional reader tokens in the `access_token` query parameter. Exclude these
URLs from reverse-proxy, CDN, and access logs or redact their credentials before
logging. The API redacts these credentials in its own request logs and unknown-route
responses. This does not configure logging in external infrastructure.

The Apache example removes incoming `X-Forwarded-For`, `Forwarded`, and `X-Real-IP`
headers before Apache adds the observed visitor IP. The Nginx example sets
`X-Forwarded-For` to `$remote_addr` and removes `Forwarded` and `X-Real-IP`. Apply these directives to
existing virtual hosts when upgrading. The web runtime sanitizes the IP chain
from its socket peer before proxying requests to the API. Both layers accept
forwarded IPs only from `SHADOWCOOK_WEB_TRUSTED_PROXIES` and
`SHADOWCOOK_API_TRUSTED_PROXIES`, respectively. These comma-separated values
accept IP addresses, CIDRs, and the `loopback`, `linklocal`, and `uniquelocal`
range names. Compose defaults to `loopback,uniquelocal`; use specific proxy
addresses or narrower CIDRs when untrusted peers share those private networks.
Keep the web listener on loopback and the API internal to Compose. Outside
Compose, unset proxy trust accepts only the directly connected peer IP.

The web container and `npm start` use `server.ts`; do not start the built Astro
entrypoint directly, as client-IP sanitization runs in this HTTP wrapper.
Password login allows ten failed attempts per visitor IP in a rolling
15-minute window and returns HTTP 429 with `Retry-After` when exhausted.
Accounts are not independently locked by failed attempts.

## Apache outage fallback

This package contains a vhost example, not the active staging/production configuration.
The repository does not identify the installed Apache versions or host filesystem paths.
Packaging and container upgrades do not install or reload Apache configuration.

Inspect `apachectl -v`, `apachectl -M` and the active HTTPS vhost on each host. The
example's selective error interception requires Apache 2.4.47+ and the existing proxy,
proxy_http, ssl, rewrite and headers modules plus alias and authz_core. Merge its outage
directives into the actual vhost and adapt the host directory and upstream as needed.
`/var/www/shadowcook-errors` is the example's suggested host path, not a container path.
Install the static file before enabling the directives:

```sh
sudo install -d -m 755 /var/www/shadowcook-errors
sudo install -m 644 errors/50x.html /var/www/shadowcook-errors/50x.html
sudo apachectl configtest
# After a successful check, use the host's normal graceful reload procedure:
sudo apachectl graceful
```

Keep `ProxyPass /_errors/ !` before every catch-all proxy, including any custom landing
website. Do not overwrite certificates or an existing vhost with the example. Use
separate host directories if staging and production share a host. Repeat the static
file installation when upgrading its copy; container upgrades do not update host files.

The page is self-contained, uses no JavaScript, fonts, bundles, APIs or external assets,
and remains usable without Node or PostgreSQL. It uses default English because Apache
cannot resolve the application locale. Its copy is generated from the UI locale system
with `node scripts/generate-static-error-page.mts`; commit the regenerated HTML after
changing that copy.

Only HTML GET/HEAD page requests enable selective 500/502/503/504 interception and
local ErrorDocuments. `/api`, `/mcp`, `/.well-known` and `/_errors` are excluded.
Upstream API responses, including JSON 4xx/5xx, pass through. Apache-generated API
connection errors may still be HTML, which the client handles safely. Local
ErrorDocument paths retain the original failure status. Static files and outage
responses use `Cache-Control: no-store`; verify CDN rules do not override it.

For Apache older than 2.4.47, remove the selective `ProxyErrorOverride On 500 502 503 504`
line and retain `ProxyErrorOverride Off`. Local ErrorDocuments still cover
Apache-generated failures; upstream-generated errors pass through. Upgrade Apache for
selective interception. Never substitute unrestricted `ProxyErrorOverride On`.
See [ProxyErrorOverride](https://httpd.apache.org/docs/2.4/mod/mod_proxy.html#proxyerroroverride)
and [ErrorDocument](https://httpd.apache.org/docs/2.4/mod/core.html#errordocument).

The optional local smoke test `bash scripts/test-apache-errors.sh` uses the existing
`httpd:2.4-alpine` Docker image with no network, published ports or database. It checks
the actual example's outage directives, page status preservation and API/MCP isolation.
It does not validate the host's certificates, modules, vhost merging or CDN behavior.

### Manual staging checklist

Use an isolated staging vhost. Do not stop production services.

- [ ] Record Apache version/modules, adapt paths, install the file, run `apachectl configtest`, then reload gracefully.
- [ ] With staging Node stopped, request `/_errors/50x.html`: 200, no-store, no redirects or asset dependencies, usable on mobile and without JavaScript.
- [ ] With staging Node unavailable, a page GET/HEAD with `Accept: text/html` returns branded static HTML and 502/503, never 200 or a redirect.
- [ ] With a mock upstream page failure, each 500/502/503/504 retains its status and uses the static page. No proxy recursion occurs.
- [ ] API 400/401/403/404/409/413/422/429/500/502/503/504 JSON passes through unchanged, even with `Accept: text/html`. Check MCP and discovery metadata too.
- [ ] Homepage and valid cookbook/category/recipe/variant direct links and refreshes work; missing routes/resources show 404 and private recipe visibility is preserved.
- [ ] Simulate a database failure, backend failure and browser offline condition separately. None claims that an existing cookbook is missing.
- [ ] Expired authentication offers login with the intended destination; 403 remains access denied. Conflict/validation/upload/rate-limit feedback retains input and displays known Retry-After intervals.
- [ ] Fail a recipe save, confirm edits remain, then retry manually; no repeated write occurs automatically.
- [ ] Inject a React child render failure in a staging test build; recovery UI replaces the failed view.
- [ ] Verify original status and no-store both directly at origin and through Cloudflare; restore the staging upstream after testing.

If Apache/the origin is unreachable, Apache cannot serve the page. Cloudflare 521/522/
523/524, DNS failures and visitor offline conditions are outside its coverage. No
Cloudflare rules or account settings are changed; edge customization is separate work.
