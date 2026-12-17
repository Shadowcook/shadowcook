## Self-host Shadowcook

The [installation guide](deployments/package/README.md) walks through installing
Shadowcook on your computer or a Linux server, from setting up Docker to signing
in as the first administrator. For the bundled database, set
`POSTGRES_PASSWORD` and `PUBLIC_WEB_ORIGIN` in `.env` and generate the instance
secret file before starting Shadowcook. The guide provides commands and examples
for each step.

Download the Docker deployment package in a clean directory.

```bash
wget https://github.com/Shadowcook/shadowcook/releases/download/deployment-latest/shadowcook-deployment-latest.tar.gz
wget https://github.com/Shadowcook/shadowcook/releases/download/deployment-latest/SHA256SUMS
sha256sum -c SHA256SUMS && tar -xzf shadowcook-deployment-latest.tar.gz
```

Open the bundled `README.md` in the extracted `shadowcook-deployment-<version>/`
directory for the instructions that match your package. Use a version-specific download
when you want to pin or reproduce the package bytes. For example, in a fresh
download directory:

```bash
wget https://github.com/Shadowcook/shadowcook/releases/download/deployment-v1.0.0/shadowcook-deployment-1.0.0.tar.gz
wget https://github.com/Shadowcook/shadowcook/releases/download/deployment-v1.0.0/SHA256SUMS
sha256sum -c SHA256SUMS && tar -xzf shadowcook-deployment-1.0.0.tar.gz
```

The version in the bundled `VERSION` file identifies the Docker configuration
and management scripts. The application has its own version. The Docker build
gets application source from the repository and ref configured in `.env`,
which defaults to the stable `production` branch. Pass a Git ref to `./upgrade.sh` to
resolve, record and rebuild from that commit. Pin the application ref as well
when you need a reproducible installation.

Maintainers can follow the [deployment package publishing guide](docs/deployment-package-publishing.md).

## Development tools

Use Node.js 26 LTS and the pnpm version pinned in `package.json`. With nvm, run
`nvm install` and `nvm use` from the workspace root to select the Node.js version
in `.nvmrc`.

Use `pnpm clone:db` from a development checkout to copy production data into a test database. Configuration and operation are documented in the [database cloning guide](docs/database-cloning.md).

## License

Shadowcook is licensed under the GNU Affero General Public
License v3.0 (AGPL-3.0-only).

You are free to use, modify, distribute, and commercially
host Shadowcook under the terms of this license.

If you modify Shadowcook and make the modified version
available over a network, you must offer its users access
to the corresponding source code as required by the AGPL.

We believe that those who benefit from open source
should help keep it open.

Build upon Shadowcook. Make it yours. Keep it open.

See [LICENSE](LICENSE) for the full license text.
