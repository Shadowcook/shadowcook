#!/usr/bin/env sh

set -eu

repository_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "${repository_root}"
package_version=$(node --input-type=commonjs -e '
  const fs = require("node:fs");
  const path = "deployments/package/VERSION";
  try {
    const value = fs.readFileSync(path, "utf8");
    const version = value.endsWith("\n") ? value.slice(0, -1) : value;
    const match = /^(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}$/.exec(version);
    if (match?.[0] !== version) {
      throw new Error("expected one stable MAJOR.MINOR.PATCH value");
    }
    console.log(version);
  } catch (error) {
    console.error(path + ": " + error.message);
    process.exitCode = 1;
  }
')
package_name="shadowcook-deployment-${package_version}"
output_directory="${SHADOWCOOK_DEPLOYMENT_OUTPUT_DIRECTORY:-${repository_root}/dist}"
temporary_directory=$(mktemp -d)

cleanup() {
  rm -rf "${temporary_directory}"
}

trap cleanup EXIT INT TERM

mkdir -p "${output_directory}" "${temporary_directory}/${package_name}"

cp "${repository_root}/deployments/package/VERSION" "${temporary_directory}/${package_name}/VERSION"
cp "${repository_root}/deployments/docker/Dockerfile" "${temporary_directory}/${package_name}/Dockerfile"
cp "${repository_root}/deployments/package/.env.example" "${temporary_directory}/${package_name}/.env.example"
cp "${repository_root}/deployments/package/apache.reverse-proxy-example.conf" "${temporary_directory}/${package_name}/apache.reverse-proxy-example.conf"
cp "${repository_root}/deployments/package/nginx.reverse-proxy-example.conf" "${temporary_directory}/${package_name}/nginx.reverse-proxy-example.conf"
cp "${repository_root}/deployments/package/compose.yaml" "${temporary_directory}/${package_name}/compose.yaml"
cp "${repository_root}/deployments/package/compose.external-postgres.yaml" "${temporary_directory}/${package_name}/compose.external-postgres.yaml"
cp -R "${repository_root}/deployments/package/errors" "${temporary_directory}/${package_name}/errors"
cp "${repository_root}/deployments/package/README.md" "${temporary_directory}/${package_name}/README.md"
cp "${repository_root}/deployments/package/upgrade.sh" "${temporary_directory}/${package_name}/upgrade.sh"
cp "${repository_root}/scripts/backup-database.sh" "${temporary_directory}/${package_name}/backup-database.sh"
cp "${repository_root}/scripts/restore-database.sh" "${temporary_directory}/${package_name}/restore-database.sh"
cp "${repository_root}/scripts/database-tools.sh" "${temporary_directory}/${package_name}/database-tools.sh"
cp "${repository_root}/deployments/package/.env.clone.example" "${temporary_directory}/${package_name}/.env.clone.example"

# Bundle the existing API helper so the deployment script works with older API images.
node "${repository_root}/scripts/bundle-clone-password.mjs" "${temporary_directory}/clone-password.cjs"
{
  printf '%s\n\n' '#!/usr/bin/env bash'
  printf '%s\n' 'write_packaged_clone_helper() {' "  cat <<'SHADOWCOOK_CLONE_PASSWORD_HELPER'"
  cat "${temporary_directory}/clone-password.cjs"
  printf '%s\n\n' SHADOWCOOK_CLONE_PASSWORD_HELPER '}'
  tail -n +2 "${repository_root}/scripts/clone-database.sh"
} > "${temporary_directory}/${package_name}/clone-database.sh"
chmod 755 "${temporary_directory}/${package_name}/upgrade.sh"
chmod 755 "${temporary_directory}/${package_name}/backup-database.sh"
chmod 755 "${temporary_directory}/${package_name}/restore-database.sh"
chmod 755 "${temporary_directory}/${package_name}/clone-database.sh"

archive_path="${output_directory}/${package_name}.tar.gz"
tar -C "${temporary_directory}" -czf "${archive_path}" "${package_name}"

printf '%s\n' "Created ${archive_path}"
