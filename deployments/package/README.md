# Install Shadowcook with Docker

Use these steps on a Linux server or your own computer. Docker builds Shadowcook
from Git and runs the web app, API, and bundled PostgreSQL database. The default
setup works on your own computer and on a server you can reach over SSH.

## 1. Install the prerequisites

- On Linux, install [Docker Engine](https://docs.docker.com/engine/install/) with
  the [Docker Compose plugin](https://docs.docker.com/compose/install/linux/).
  Follow the instructions for your Linux distribution.
- On macOS or Windows, install and start
  [Docker Desktop](https://docs.docker.com/desktop/). On Windows, run the commands
  in a WSL terminal with Docker Desktop integration enabled for that distribution.
- Have Git, OpenSSL, and tar available in your terminal. The machine running Docker
  needs internet access to fetch the source code, base images, and dependencies.
  You can use a text editor such as Nano to edit the configuration.

On Ubuntu, Debian, or an Ubuntu WSL distribution, install these command-line
tools with `sudo apt update && sudo apt install git openssl tar nano`.

Check that your terminal can reach Docker and find the required tools.

```sh
docker info
docker compose version
git --version
openssl version
tar --version
```

## 2. Download and unpack the package

Download `shadowcook-deployment-latest.tar.gz` and `SHA256SUMS` from the
[deployment release](https://github.com/Shadowcook/shadowcook/releases/tag/deployment-latest).
Save both files in the same empty directory on the machine that will run
Shadowcook. Open a terminal in that directory, then run the following command
to verify the archive and extract it if the check succeeds.

```sh
sha256sum -c SHA256SUMS && tar -xzf shadowcook-deployment-latest.tar.gz
```

On macOS, use `shasum -a 256 -c SHA256SUMS` in place of
`sha256sum -c SHA256SUMS`. For a version-specific download, use the filename and
checksum from that release.

The archive creates a directory named `shadowcook-deployment-<version>`. In the
example below, replace `1.0.0` with the version in the extracted directory's name.
Run the remaining installation commands from inside that directory.

```sh
cd shadowcook-deployment-1.0.0
```

## 3. Set the required values in .env

For a fresh installation, copy the example to the hidden configuration file
`.env` and restrict access to it.

```sh
cp -n .env.example .env
chmod 600 .env
```

Generate a random password for the bundled PostgreSQL database.

```sh
openssl rand -hex 32
```

Open `.env` in your editor, for example with `nano .env`. Edit the existing
lines for these two settings. In Nano, press Ctrl+O and then Enter to save,
and Ctrl+X to close the editor.

| Setting | What to enter |
| --- | --- |
| `POSTGRES_PASSWORD` | Paste the password printed by OpenSSL after `POSTGRES_PASSWORD=`. The command produces 64 hexadecimal characters that can also be used in the database URL. |
| `PUBLIC_WEB_ORIGIN` | Use `http://localhost:4321` for both a local install and the SSH tunnel below. If you already have a public HTTPS address, use that exact origin instead, for example `https://cookbook.example.com`. Include the scheme and any non-default port. |

Leave `INSTANCE_SECRET_KEY_FILE=./secrets/instance_secret_key` in place and create
the file in the next step. The bundled database name, user, and loopback bind
addresses can keep their defaults. Leave `PUBLIC_API_ORIGIN` commented out so
it follows the web origin. The upgrade script fills in `SHADOWCOOK_BUILD_COMMIT`
and records the selected commit in `SHADOWCOOK_SOURCE_REF`.

Optionally set `BOOTSTRAP_ADMIN_EMAIL` to your own email address. The default
first sign-in is `admin@localhost`. This setting takes effect when the first
administrator is created.

### If you already have a PostgreSQL database

For a first installation with your own database, set these values in
`.env` in place of configuring `POSTGRES_PASSWORD`.

```dotenv
COMPOSE_FILE=compose.external-postgres.yaml
DATABASE_URL=postgresql://shadowcook:YOUR_PASSWORD@postgres.example.com:5432/shadowcook
```

Replace the example user, password, host, port, and database name with your
connection details. Uncomment the `DATABASE_URL` line and percent-encode
reserved characters in credentials, for example `@` as `%40`. Create the
database first and give the connection role permission to create and migrate
Shadowcook tables. Use an address reachable from the API container.
`localhost` inside the container refers to the container itself. Configure the
web origin and create the instance secret as for the bundled database.

## 4. Create the instance secret

Generate a separate key for this installation. The command writes 32 random
bytes encoded as Base64 directly to the file. The shell's `set -C` prevents
accidentally overwriting an existing key.

```sh
mkdir -p secrets
chmod 700 secrets
(set -C; umask 022; openssl rand -base64 32 > secrets/instance_secret_key)
```

The private directory limits access on the host. Docker Compose mounts the file
into the API container, where the application runs as a non-root user and needs
to read it. Keep the key with your backups because it decrypts settings stored
in PostgreSQL. Reuse it when upgrading or restoring this instance.
[Docker Compose file-backed secrets](https://docs.docker.com/reference/compose-file/services/#secrets)

## 5. Build and start Shadowcook

Validate your configuration, then build and start the services from the stable
`production` branch. Run the upgrade command with a restrictive file creation
mask because it rewrites `.env`.

```sh
docker compose config --quiet && (umask 077; ./upgrade.sh production)
docker compose ps
```

The first build downloads dependencies and can take several minutes. The API
creates the database tables and loads the initial deployment data. The web
container starts after the API passes its health check. Run `docker compose ps`
again until the web and API services show as healthy.

## 6. Open Shadowcook and sign in

- **On your own computer:** Open <http://localhost:4321/login> in Chrome or Firefox.
  The production login uses a Secure cookie, which these browsers accept on
  localhost. [Browser cookie behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies)
- **On a remote server:** In a terminal on your own computer, open the SSH
  tunnel below. Replace `your-user@your-server` with the SSH username and
  address you use to log in. Keep that terminal open and use the same
  <http://localhost:4321/login> address in Chrome or Firefox.
- **With an existing HTTPS endpoint:** Open `/login` at the address you set in
  `PUBLIC_WEB_ORIGIN`.

```sh
ssh -N -L 127.0.0.1:4321:127.0.0.1:4321 your-user@your-server
```

On the machine running Shadowcook, find the initial administrator's email and
temporary password in the API log.

```sh
docker compose logs api | grep "Bootstrap administrator created"
```

Sign in with those credentials and follow the prompt to change the password.
The temporary password is logged only when the administrator is created.
Treat that log output as private.

If the web app fails to start, check `docker compose ps -a` and
`docker compose logs --tail=100 api web`. A port conflict with the bundled
database can be resolved by changing `SHADOWCOOK_POSTGRES_PORT` in `.env`, for
example to `5433`. If port `4321` is already taken, choose a free
`SHADOWCOOK_HTTP_PORT` and update any corresponding port in
`PUBLIC_WEB_ORIGIN`, the browser URL, and the SSH command.

## Updating an installation

To update to the latest stable application version, run the upgrade script from
the deployment directory with the `production` branch.

```sh
(umask 077; ./upgrade.sh production)
```

The script fetches the requested Git ref, resolves its commit, and stores the
full commit hash in both `SHADOWCOOK_SOURCE_REF` and `SHADOWCOOK_BUILD_COMMIT`.
It passes the commit, Compose project name, and `PUBLIC_WEB_ORIGIN` explicitly to the Docker Compose
build, rebuilds both application images, and recreates changed containers. The
web footer displays that commit. The build uses plain progress output by default.
Set `COMPOSE_PROGRESS` in the shell when invoking the script to select another
output mode. If the build or container update fails, the script restores the
previous `.env` file. Use a full commit hash or immutable release tag for
repeatable production deployments. After every successful recreation, it
removes unused images carrying `net.shadowcook.project=<current-project>`.
`SHADOWCOOK_BUILD_PROJECT` supplies the project name to every Dockerfile stage;
the project label is set before dependency installation, compilation, and runtime
assembly. This includes intermediate images created by the classic Docker builder.
Other projects' images, shared base images such as `node`, and legacy images
without the project label are retained. BuildKit's separate build cache is not
removed by this image cleanup.
The script resolves the project and image names through Compose, rejects image
tags labelled as belonging to another project before building, and verifies both
labels on the built runtime images before it recreates containers.
The requested Git ref must include the deployment
Dockerfile shipped in this package. Intermediate-image cleanup requires the
requested Git ref's Dockerfile to apply `SHADOWCOOK_BUILD_PROJECT` in every stage;
updating the server package alone does not change the Dockerfile fetched from Git.

## Multiple instances on one server

Extract the package into a separate directory for each instance. Each directory
has its own `.env`, secret file, backup directories, and restore logs.
Set a unique `COMPOSE_PROJECT_NAME` in each `.env`. Compose uses it to prefix
container, network, and bundled PostgreSQL volume names. Service names remain
`api`, `web`, and `postgres` within each project's network.

Container names are explicitly `${COMPOSE_PROJECT_NAME}-api`,
`${COMPOSE_PROJECT_NAME}-web`, and, in bundled mode,
`${COMPOSE_PROJECT_NAME}-postgres`, without a numeric suffix. Each service runs
as one container per project; fixed container names do not support scaling a
service to multiple replicas. Changing only this container naming configuration
keeps the existing database volume when the project name stays the same.

The new `.env.example` sets `SHADOWCOOK_IMAGE_TAG=${COMPOSE_PROJECT_NAME}`, so
changing the project name also selects separate application image tags.
When adding an instance using an older `.env`, replace its shared `local` image
tag with a unique tag or the same `${COMPOSE_PROJECT_NAME}` expression.
Application images must be separate even at the same commit when the public
origins differ.

For an existing default deployment and an additional test instance:

| Setting                    | Existing instance                   | Additional instance                 |
| -------------------------- | ----------------------------------- | ----------------------------------- |
| `COMPOSE_PROJECT_NAME`     | `shadowcook`                        | `shadowcook-test`                   |
| `SHADOWCOOK_IMAGE_TAG`     | Keep the existing tag, e.g. `local` | `${COMPOSE_PROJECT_NAME}`           |
| `SHADOWCOOK_HTTP_PORT`     | `4321`                              | `4322`                              |
| `SHADOWCOOK_POSTGRES_PORT` | `5432`                              | `5433`                              |
| `PUBLIC_WEB_ORIGIN`        | `https://cookbook.example.com`      | `https://test-cookbook.example.com` |

Host bind addresses and ports must not overlap. Internal container ports remain
the same. With external PostgreSQL, use a separate database per instance.
`SHADOWCOOK_POSTGRES_PORT` only applies to the bundled database.

Generate a separate instance secret for each new instance. Keep the existing
instance's `.env` and secret when replacing deployment package files. Do not
overwrite them with `.env.example` or a newly generated key.

Keep the existing deployment's project name. The default is `shadowcook`;
changing it selects a different database volume and does not move existing data.
Run Compose and upgrade commands from the intended instance's deployment directory.

## Starting containers and applying configuration

After the initial deployment, start the stack or apply changed runtime settings with:

```bash
docker compose up -d
```

Both Compose variants use local API and web images without rebuilding or pulling
them when those images already exist. Missing application images are built from
the configured Git ref. `docker compose down` followed by `docker compose up -d`
also reuses existing images; `down` without `--volumes` retains the bundled
PostgreSQL data volume.

Compose reads the deployment `.env` again and recreates containers whose runtime
configuration changed. `docker compose restart` and `docker compose start` keep
the environment from the existing containers.

Use `./upgrade.sh <git-ref>` for a commit change. Changing only
`SHADOWCOOK_SOURCE_REF` or `SHADOWCOOK_BUILD_COMMIT` in `.env` does not rebuild an
existing image. After changing `PUBLIC_WEB_ORIGIN`, rebuild the images and apply
the configuration explicitly because the origin is a build argument.

```bash
docker compose build
docker compose up -d
```

`INSTANCE_SECRET_KEY_FILE` is mounted only as a Docker secret. Keep that file
outside version control and retain the same key with database backups: it is
required to decrypt operational secrets stored in PostgreSQL.

To require Cloudflare Turnstile for public registration, set both
`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET` in `.env`, run `docker compose up -d`
to recreate the API container, then enable Turnstile in the registration
settings.

The web listener forwards `/api/*`, `/mcp`, and MCP OAuth discovery requests to
the internal API. With the default `PUBLIC_API_ORIGIN`, the MCP URL is your web
origin followed by `/api/mcp`. The direct `/mcp` path uses the same canonical
OAuth resource metadata. An unauthenticated MCP initialize request returns HTTP
401 with a `WWW-Authenticate` header pointing to OAuth metadata.

## Recipe image storage

Both Compose variants store recipe images in the persistent, project-scoped
`recipe_media` Docker volume, mounted at `/var/lib/shadowcook/media` in the API
container. Like the bundled PostgreSQL volume, Docker manages its host location.
The deployment `.env` does not configure a media host path.

Instance administrators configure published image history at
`/admin/settings/media`. The default retains five distinct published images per
recipe plus its active draft image. Set a positive number to change the limit,
or zero for unlimited published image history. Changes apply on the next
publication or hourly cleanup; orphan-upload cleanup remains active. Raising
the limit does not restore previously deleted images.

Operators can configure an external storage backend through a Docker volume
driver or a Compose override for `volumes.recipe_media`. A filesystem mounted on
the host can back a volume configured with the local driver's bind options.
Configure the backing storage before creating the volume and starting the API.
Changing an existing backend requires copying existing images; it does not move
them automatically. Manage external mounts through the volume configuration,
rather than mounting directly over Docker-managed internal volume directories.
See the [Docker volume documentation](https://docs.docker.com/engine/storage/volumes/).

The API uses filesystem operations for reading and writing image files,
creating and listing directories, reading file metadata, and recursively
removing unused image directories. Storage must support these operations and
provide access for API container UID/GID `1000:1000`. Shadowcook has no native
S3 backend. An S3 filesystem or volume driver requires compatibility validation;
S3 mounts do not necessarily provide full filesystem semantics. See the
[Mountpoint for Amazon S3 documentation](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mountpoint-usage.html).

Back up the media volume or its external storage alongside the database and
instance secret. The database backup script includes no image files.

## Clone production data to a test database

Run the clone on Linux with Bash and access to the local Docker daemon. You can
copy `clone-database.sh` on its own to another directory. Its SQL and configuration
parser are embedded. The PostgreSQL tools run in
`postgres:17.6-alpine` by default. For other server versions, set
`SHADOWCOOK_CLONE_POSTGRES_IMAGE` to a client image compatible with both servers.
The packaged script embeds the Shadowcook password helper. It runs in a
temporary `node:26.15.0-alpine` container. Docker pulls the runtime images
if they are missing locally. The clone needs only the script, its operator
configuration, and Docker on the deployment host.

Create a private configuration once with `cp -n .env.clone.example .env.clone`
and `chmod 600 .env.clone`. Edit both URLs to point to different databases.
For example, use the PostgreSQL ports already published to the deployment host's
loopback interface:

```dotenv
SOURCE_DATABASE_URL='postgresql://user:password@127.0.0.1:23010/shadowcook-prod'
TARGET_DATABASE_URL='postgresql://user:password@127.0.0.1:23011/shadowcook-stg'
```

Docker uses Linux host networking to reach these ports. Keep them on loopback.
Use literal URLs with explicit database names and percent-encode reserved
characters in credentials. The source role needs read access to its public
tables and sequences. The target database must exist, and its role needs
`CREATEDB`, `CREATE` on the target database, ownership of its `public` schema,
and permission to install copied extensions.

```bash
./clone-database.sh
./clone-database.sh --execute
./clone-database.sh --env-file .env.clone.dev --execute
```

The first command performs read-only preflight checks and displays the resolved
source and target without credentials. Before execution, back up the target
and stop its Shadowcook clients. `--execute` authorizes replacement of the
target's `public` schema. Optionally pass `--confirm-target DATABASE` to check
the resolved database name before copying. Set
`CLONE_TEST_PASSWORD='your-test-password'` in the selected clone configuration
to skip the password prompt. When the setting is absent, the script tries
`./clone-secret`, then `--admin-password-stdin` when requested, then a hidden
prompt. Clone passwords must be non-empty and at most 1024 characters. The
clone accepts them regardless of entropy. The archive leaves both `.env.clone` and
`clone-secret` in place when extracted over an existing installation.

The script stages and sanitizes the copy before replacing the target schema in
one transaction. If replacement would damage another schema, it rolls back.
The cloned user passwords are reset, tokens and sessions are removed, and
copied mail delivery is disabled. Recipe text and other retained business data
can still contain personal information. Restrict access to the test database
and any retained diagnostic logs. The script runs neither the API server nor
database migrations. Recipe media files are outside the database clone. Copy
them separately into the target's own media storage before starting the target.

## Database backup

Run the backup script from the deployment directory:

```bash
bash ./backup-database.sh
```

From a repository checkout, use `pnpm backup:db --env-file /path/to/production/.env`.
The local repository `.env` normally selects the development database. Select
the production deployment `.env` explicitly when running outside its directory.
An optional `--output-dir /path/to/backups` changes the destination.

The script requires Bash and `sha256sum` on the host. For bundled deployments,
it uses Docker Compose to execute `pg_dump` and `pg_restore` inside the running
`postgres` service. PostgreSQL client tools are not required on the host. The
Compose file is selected by `COMPOSE_FILE` in the selected `.env`, defaulting to
`compose.yaml` beside that file. The script does not start or recreate containers.
Credentials come from `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD`.
The dump streams directly into the backup directory on the host; archive
validation streams the dump back to `pg_restore` through standard input.

For `DATABASE_URL`, or standalone bundled credentials without a Compose file,
the script uses host `pg_dump` and `pg_restore`. These tools must match the server
major version or a supported newer version. Standalone bundled credentials use
`SHADOWCOOK_POSTGRES_BIND` and `SHADOWCOOK_POSTGRES_PORT`, defaulting to
`127.0.0.1:5432`; all-interface binds use loopback. File values take precedence
over inherited connection settings. Values are single-line literals, optionally
single- or double-quoted; shell commands and variable substitutions are not executed.
Quote values containing `#` and percent-encode reserved URL characters in
`DATABASE_URL`.

Each run creates `backups/YYYYmmddTHHMMSSZ/` beside the selected `.env` using
UTC. It writes a custom-format `database.dump`, its `SHA256SUMS`, an archive
contents listing, and diagnostic logs. New directories and files are accessible
only to the current user. Existing timestamp directories are never overwritten.
Failed backups retain the incomplete dump as `database.dump.partial`; only
successful archive validation produces `database.dump`.

The dump contains the complete database schema and data, including stored
encrypted secrets. Keep the instance encryption key separately for recovery.
Filesystem media and PostgreSQL cluster roles are outside this database backup.
`pg_restore --list` validates the archive directory; it does not perform a
restore test. To verify the checksum, run `sha256sum --check SHA256SUMS` inside
the timestamp directory.

## Database restore

Keep `database-tools.sh` beside both `backup-database.sh` and `restore-database.sh`.
From the deployment directory, first validate a successful backup:

```bash
bash ./restore-database.sh backups/BACKUP_TIMESTAMP
```

This checks the SHA-256 checksum and archive contents without modifying the database.
Partial or empty dumps and backups without their checksum are rejected. Select a
specific `.env` with `--env-file /path/to/production/.env`. In a repository
checkout, use `pnpm restore:db backups/BACKUP_TIMESTAMP` with the same options.

Stop the application services while keeping PostgreSQL running, then execute recovery:

```bash
docker compose stop api web
bash ./restore-database.sh backups/BACKUP_TIMESTAMP --execute
docker compose start api web
```

Run the final command only after a successful restore. The restore script executes
`pg_restore` inside the running `postgres` service for bundled deployments and
does not require PostgreSQL client tools on the host. Existing database objects
represented in the dump and their data are replaced in one transaction using
`--clean --if-exists --single-transaction --exit-on-error`. Objects outside the dump
are retained. Restore errors abort the transaction. Ownership and access grants
are not restored; the configured user owns the restored objects. The existing
instance encryption key must match the backup to decrypt operational secrets.

If the database itself was deleted, append `--create-database` to the execute
command. This creates the `.env`'s `POSTGRES_DB` through the `postgres` maintenance
database before restoring. It fails if the target database already exists.
Creation requires `POSTGRES_*` credentials; external `DATABASE_URL` databases
must be created separately. Database creation is outside the restore transaction,
so failed recovery can leave a newly created database empty. If the Docker volume
was deleted, prepare a running PostgreSQL service with the required database user
before running recovery.

Diagnostics are retained in private `restore-logs/YYYYmmddTHHMMSSZ.XXXXXX/`
directories beside the selected `.env`. The script does not stop, start, or
recreate application or database containers. Check validation does not test a
restore transaction or establish that the target database exists.

For manual recovery into a separately prepared empty database with host client tools:

```bash
pg_restore --exit-on-error --no-owner --no-acl --dbname=RESTORE_DATABASE database.dump
```
