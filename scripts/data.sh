#!/usr/bin/env bash
#
# Sync, back up, and recover the editable-website data folder (SQLite DB +
# content-addressed assets) between your local machine and a deployment.
#
# Deployments are reached through a driver: 'fly' (Fly.io, the default), 'ssh'
# (any VPS reachable over plain ssh, running the app via docker compose or bare
# node), or 'cloudflare' (Cloudflare Workers). All provider-specific behavior funnels through five
# primitives — ensure_running, remote, sftp_get, sftp_put, restart_app —
# everything else is identical across providers.
#
# Safety model
#   - The database is copied only as a `VACUUM INTO` snapshot — never a raw file
#     copy, which in WAL mode loses or corrupts data.
#   - Assets are content-addressed and immutable, so they sync additively and
#     are never rolled back; a DB rollback just re-points at the same pool
#     (safe within ASSET_GRACE_PERIOD_DAYS, which is exactly the post-push
#     window an undo is for).
#   - `push` snapshots the current remote DB first (on the volume AND mirrored
#     locally) so it can be undone, validates before and after, and swaps the
#     DB at boot with no live connection open.
#
# Usage: ./scripts/data.sh help (or pnpm data:help) prints the command reference.
#
# Fly driver: the target app is read from fly.toml (app = '...'), same as the
# fly CLI. Override with -a <app> or the FLY_APP environment variable (-a wins).
#
# Ssh driver: configured via environment variables or .env (environment wins).
# For a server managed by scripts/vps-deploy.sh, DEPLOY_HOST is the only key
# needed — the rest is discovered from the server. The explicit keys are for
# other setups (bare node, hand-managed compose) and always override:
#   DEPLOY_HOST      user@host to ssh into (setting this selects the driver)
#   RESTART_CMD      how to restart the app, e.g. 'docker restart editable'
#   REMOTE_EXEC      command prefix to enter the app context, e.g.
#                    'docker exec editable' (empty = bare node on the host)
#   REMOTE_APP_DIR   app dir inside the exec context (default /app)
#   REMOTE_DATA_DIR  data dir inside the exec context (default /data)
#   HOST_DATA_DIR    data dir as visible to scp on the host — set when it's a
#                    docker bind mount (default: REMOTE_DATA_DIR)
#   DEPLOY_NAME      label for backups and messages (default: the host)
#   DEPLOY_DRIVER    'fly', 'ssh', or 'cloudflare' — set explicitly to override
#                    the inference
#
# Cloudflare driver: selected by an ORIGIN in wrangler.jsonc, the site's address,
# or by a URL as DEPLOY_HOST, which wins, such as for a site running locally. The
# Worker is the one in wrangler.jsonc, or DEPLOY_NAME or -a <name>. Its data is
# reached with a random DATA_TOKEN, a secret set for the time a command runs.
# What a server keeps on disk is kept in a temporary folder here, so backups
# exist only in data-backups/. Against `pnpm cloudflare:dev`, set DATA_TOKEN
# yourself, for both.
#
set -euo pipefail

DATA_DIR_LOCAL="${DATA_DIR:-data}"
BACKUP_DIR_LOCAL="data-backups"
KEEP_BACKUPS="${KEEP_BACKUPS:-10}"
APP="${FLY_APP:-}"
ASSET_RE='^[a-f0-9]{64}(\.|$)'

# Strip -a <app> from anywhere in the arg list (like fly's own commands).
APP_ARG=""
ARGS=()
while [ $# -gt 0 ]; do
	case "$1" in
		-a)
			[ $# -ge 2 ] || { echo "Error: -a requires an app name" >&2; exit 2; }
			APP="$2"
			APP_ARG="$2"
			shift
			;;
		*) ARGS+=("$1") ;;
	esac
	shift
done
set -- ${ARGS[@]+"${ARGS[@]}"}

# Only commands with both local and remote implementations accept a target flag.
TARGET_REMOTE=false
case "${1:-}" in
	backup | backups | restore | verify | translations | purge-translations)
		TARGET_ARGS=()
		for target_arg in "$@"; do
			case "$target_arg" in
				--remote) TARGET_REMOTE=true ;;
				--local) echo "Error: Local is the default; omit --local" >&2; exit 2 ;;
				*) TARGET_ARGS+=("$target_arg") ;;
			esac
		done
		set -- "${TARGET_ARGS[@]}"
		;;
	*)
		for target_arg in "$@"; do
			case "$target_arg" in
				--remote | --local) echo "Error: ${1:-Command} has a fixed target and does not accept $target_arg" >&2; exit 2 ;;
			esac
		done
		;;
esac

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Fall back to the app declared in fly.toml (-a and FLY_APP take precedence).
FLY_TOML_APP=""
if [ -f "$SCRIPT_DIR/../fly.toml" ]; then
	FLY_TOML_APP="$(sed -n -E "s/^app[[:space:]]*=[[:space:]]*[\"']?([A-Za-z0-9-]+).*/\1/p" "$SCRIPT_DIR/../fly.toml" | sed -n '1p')"
	APP="${APP:-$FLY_TOML_APP}"
fi

# ---- deploy driver -----------------------------------------------------------
# Ssh-driver configuration may live in .env — the environment wins over .env.
if [ -f "$SCRIPT_DIR/../.env" ]; then
	while IFS='=' read -r key value; do
		case "$key" in
			DEPLOY_DRIVER | DEPLOY_HOST | DEPLOY_NAME | REMOTE_APP_DIR | REMOTE_DATA_DIR | HOST_DATA_DIR | REMOTE_EXEC | RESTART_CMD)
				# Strip one layer of surrounding quotes.
				value="${value%\"}"; value="${value#\"}"
				value="${value%\'}"; value="${value#\'}"
				eval "current=\${$key:-}"
				[ -n "$current" ] || eval "$key=\$value"
				;;
		esac
	done <"$SCRIPT_DIR/../.env"
fi

# A string from wrangler.jsonc, on a line of its own or in vars, unless it is commented out.
wrangler_value() {
	sed -n -E "/^[[:space:]]*\/\//d; s/^([[:space:]]*|.*\"vars\".*)\"$1\":[[:space:]]*\"([^\"]*)\".*/\2/p" "$SCRIPT_DIR/../wrangler.jsonc" 2>/dev/null | sed -n '1p' || true
}

DRIVER="${DEPLOY_DRIVER:-}"
AMBIGUOUS=false
if [ -z "${DEPLOY_HOST:-}" ] && { [ -z "$DRIVER" ] || [ "$DRIVER" = "cloudflare" ]; }; then
	DEPLOY_HOST="$(wrangler_value ORIGIN)"
	if [ -n "$DEPLOY_HOST" ]; then
		[ -n "$DRIVER" ] || [ -z "$FLY_TOML_APP" ] || AMBIGUOUS=true
		DRIVER=cloudflare
	fi
fi
if [ -z "$DRIVER" ]; then
	case "${DEPLOY_HOST:-}" in
		http://* | https://*) DRIVER=cloudflare ;;
		?*) DRIVER=ssh ;;
		*) DRIVER=fly ;;
	esac
fi
[ "$DRIVER" = "fly" ] || [ "$DRIVER" = "ssh" ] || [ "$DRIVER" = "cloudflare" ] || {
	echo "Error: Unknown DEPLOY_DRIVER '$DRIVER' (expected 'fly', 'ssh', or 'cloudflare')" >&2
	exit 2
}

DEPLOY_HOST="${DEPLOY_HOST:-}"
REMOTE_APP_DIR="${REMOTE_APP_DIR:-/app}"
REMOTE_DATA="${REMOTE_DATA_DIR:-/data}"
HOST_DATA_DIR="${HOST_DATA_DIR:-}"
REMOTE_EXEC="${REMOTE_EXEC:-}"

# A vps-deploy.sh-managed server needs only DEPLOY_HOST — the marker file at
# /srv/editable/.deploy_env names the container and host data path, the way
# fly.toml resolves the rest for the fly driver. Explicit values always win,
# and without the marker (bare node, hand-managed compose) nothing changes
# and the explicit keys below stay required.
SSH_CONFIG_DISCOVERED=false
discover_ssh_config() {
	[ "$SSH_CONFIG_DISCOVERED" = false ] || return 0
	SSH_CONFIG_DISCOVERED=true

	if [ "$DRIVER" = "ssh" ] && [ -n "$DEPLOY_HOST" ] &&
		[ -z "$REMOTE_EXEC" ] && [ -z "${RESTART_CMD:-}" ] && [ -z "$HOST_DATA_DIR" ]; then
		local marker container
		marker="$(ssh "$DEPLOY_HOST" 'cat /srv/editable/.deploy_env 2>/dev/null' 2>/dev/null || true)"
		if [ -n "$marker" ]; then
			container="$(printf '%s\n' "$marker" | sed -n 's/^CONTAINER_NAME=//p')"
			if printf '%s' "$container" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]*$'; then
				REMOTE_EXEC="docker exec $container"
				RESTART_CMD="docker restart $container"
				HOST_DATA_DIR="$(printf '%s\n' "$marker" | sed -n 's/^HOST_DATA_DIR=//p')"
			fi
		fi
	fi

	HOST_DATA_DIR="${HOST_DATA_DIR:-$REMOTE_DATA}"
}

if [ "$DRIVER" = "ssh" ]; then
	APP="${DEPLOY_NAME:-${DEPLOY_HOST#*@}}"
fi

TMP="$(mktemp -d)"
TOKEN_SET=false
cleanup() {
	rm -rf "$TMP"
	[ "$TOKEN_SET" = false ] || wrangler secret delete DATA_TOKEN --name "$APP" </dev/null >/dev/null 2>&1 ||
		echo "Warning: could not remove the secret DATA_TOKEN from '$APP'. Remove it with: pnpm dlx wrangler@4 secret delete DATA_TOKEN --name $APP" >&2
}
trap cleanup EXIT

wrangler() { pnpm dlx wrangler@4 "$@"; }

if [ "$DRIVER" = "cloudflare" ]; then
	APP="${APP_ARG:-${DEPLOY_NAME:-$(wrangler_value name)}}"
	REMOTE_DATA="$TMP/remote"
	mkdir -p "$REMOTE_DATA/assets"
fi

die() { echo "Error: $*" >&2; exit 1; }
info() { echo "→ $*"; }

# plural <n> <singular> [<plural>] → "1 entry" / "3 entries"
plural() { [ "$1" -eq 1 ] && echo "$1 $2" || echo "$1 ${3:-${2}s}"; }

need_app() {
	[ "$AMBIGUOUS" = false ] || die "Both fly.toml and wrangler.jsonc name a site — comment out the one you don't use, or set DEPLOY_DRIVER to 'fly' or 'cloudflare'"
	if [ "$DRIVER" != "fly" ]; then
		case "${DEPLOY_HOST:-}" in
			http://* | https://*) ;;
			*.workers.dev | *.workers.dev/) die "DEPLOY_HOST is missing its https:// — set DEPLOY_HOST='https://$DEPLOY_HOST'" ;;
		esac
	fi
	discover_ssh_config
	local provider
	if [ "$DRIVER" = "cloudflare" ]; then
		provider="Cloudflare"
		[[ -n "$APP" && "$DEPLOY_HOST" =~ ^https?:// ]] || die "No site configured — set the name and \"ORIGIN\": \"https://…\" in wrangler.jsonc"
	elif [ "$DRIVER" = "ssh" ]; then
		provider="VPS"
		[ -n "${DEPLOY_HOST:-}" ] || die "No deploy host configured — set DEPLOY_HOST='user@host' in .env or the environment"
	else
		provider="Fly.io"
		[ -n "$APP" ] || die "No app configured — set app = 'my-site' in fly.toml, or pass -a <app>"
	fi
	info "$provider: $APP"
}

confirm() {
	local reply
	printf '%s [y/N] ' "$1"
	read -r reply </dev/tty
	[ "$reply" = "y" ] || [ "$reply" = "Y" ] || die "Aborted."
}

MID=""
ensure_running() {
	if [ "$DRIVER" = "cloudflare" ]; then
		if [ -z "${DATA_TOKEN:-}" ]; then
			info "Opening '$APP' for a data transfer…"
			# Setting a secret would create a site that does not exist.
			wrangler secret list --name "$APP" </dev/null >"$TMP/wrangler.log" 2>&1 ||
				{ cat "$TMP/wrangler.log" >&2; die "Could not open '$APP' (signed in? pnpm dlx wrangler@4 login)"; }
			DATA_TOKEN="$(node -p 'crypto.randomBytes(32).toString("hex")')"
			# Set first, so an interrupted command removes the secret too.
			TOKEN_SET=true
			printf '%s' "$DATA_TOKEN" | wrangler secret put DATA_TOKEN --name "$APP" >"$TMP/wrangler.log" 2>&1 ||
				{ cat "$TMP/wrangler.log" >&2; die "Could not set the secret DATA_TOKEN on '$APP'"; }
		fi
		cloudflare_data wait
		return
	fi
	if [ "$DRIVER" = "ssh" ]; then
		# A VPS is always on — just confirm it's reachable before starting work.
		ssh -o ConnectTimeout=10 "$DEPLOY_HOST" true >/dev/null 2>&1 ||
			die "Cannot reach '$DEPLOY_HOST' over ssh"
		return
	fi
	# sed (not head) reads all input, avoiding a SIGPIPE that pipefail would trip.
	# flyctl pads the -q output with whitespace, so strip it.
	MID="$(fly machine list -a "$APP" -q | sed -n '1p' | tr -d '[:space:]')"
	[ -n "$MID" ] || die "No machine found for app '$APP'."
	fly machine start "$MID" -a "$APP" >/dev/null 2>&1 || true
}

# Run a remote helper command, retrying while the machine comes back after a
# restart. Prints the first non-empty output; fails only after all attempts —
# a failed ssh connection must never read as a failed check.
remote_retry() {
	local out
	for _ in 1 2 3 4 5 6; do
		out="$(remote "$@" 2>/dev/null || true)"
		if [ -n "$out" ]; then
			printf '%s' "$out"
			return 0
		fi
		sleep 5
	done
	return 1
}

# Verify remote DB health from command *output*, not exit code (fly ssh does
# not reliably propagate the remote exit status).
verify_remote() {
	local ctx="$1" out
	out="$(remote_retry integrity)" ||
		die "Could not reach '$APP' to verify (the machine may still be coming up) — the data operation itself succeeded; verify later with: pnpm data:verify --remote"
	printf '%s' "$out" | grep -qx 'ok' || die "Remote integrity_check failed — $ctx"
	out="$(remote_retry check-assets)" ||
		die "Could not reach '$APP' to verify assets — the data operation itself succeeded; verify later with: pnpm data:verify --remote"
	printf '%s' "$out" | grep -q '^OK:' || die "Remote references missing assets — $ctx"
}

# Run the in-app helper over SSH (pty-less, binary-safe). REMOTE_EXEC enters
# the app context on generic hosts (e.g. 'docker exec editable'); the env
# prefix runs inside that context, so DATA_DIR always names the in-app path.
remote() {
	if [ "$DRIVER" = "cloudflare" ]; then
		remote_cloudflare "$@"
	elif [ "$DRIVER" = "ssh" ]; then
		# shellcheck disable=SC2029
		ssh "$DEPLOY_HOST" "${REMOTE_EXEC:+$REMOTE_EXEC }env DATA_DIR='$REMOTE_DATA' sh $REMOTE_APP_DIR/scripts/remote-db.sh $*"
	else
		fly ssh console -a "$APP" --machine "$MID" -C "sh $REMOTE_APP_DIR/scripts/remote-db.sh $*"
	fi
}

cloudflare_data() {
	SITE_URL="$DEPLOY_HOST" DATA_TOKEN="$DATA_TOKEN" DATA_DIR="$REMOTE_DATA" \
		node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/cloudflare-data.js" "$@"
}

# The helper's commands for a site without files: records and assets come from
# the site, and the helper does the rest in the temporary folder.
remote_cloudflare() {
	case "$1" in
		backup) cloudflare_data export "$REMOTE_DATA/backups/$2.sqlite3" ;;
		snapshot) cloudflare_data export "$2" ;;
		list-assets | check-assets | purge-translations | restore-history) cloudflare_data "$@" ;;
		tar-assets) cloudflare_data get-assets && run_remote_helper tar-assets ;;
		extract-assets) run_remote_helper extract-assets && cloudflare_data put-assets ;;
		integrity | summary | translations)
			rm -f "$REMOTE_DATA/db.sqlite3"
			cloudflare_data export "$REMOTE_DATA/db.sqlite3" && run_remote_helper "$1"
			;;
		prepare | clean-incoming | promote-stage | list-backups | prune-backups) run_remote_helper "$@" ;;
		*) die "'$1' is not available on Cloudflare" ;;
	esac
}
run_remote_helper() { DATA_DIR="$REMOTE_DATA" sh "$SCRIPT_DIR/remote-db.sh" "$@"; }

# Translate an in-app data path to the path scp sees on the host — they only
# differ when the data dir is a docker bind mount (HOST_DATA_DIR).
host_path() {
	case "$1" in
		"$REMOTE_DATA"/*) printf '%s%s' "$HOST_DATA_DIR" "${1#"$REMOTE_DATA"}" ;;
		*) printf '%s' "$1" ;;
	esac
}

sftp_get() {
	if [ "$DRIVER" = "cloudflare" ]; then
		cp "$1" "$2"
	elif [ "$DRIVER" = "ssh" ]; then
		scp -q "$DEPLOY_HOST:$(host_path "$1")" "$2"
	else
		fly ssh sftp get -a "$APP" --machine "$MID" "$1" "$2"
	fi
}
sftp_put() {
	if [ "$DRIVER" = "cloudflare" ]; then
		cp "$1" "$2"
	elif [ "$DRIVER" = "ssh" ]; then
		scp -q "$1" "$DEPLOY_HOST:$(host_path "$2")"
	else
		fly ssh sftp put -a "$APP" --machine "$MID" "$1" "$2"
	fi
}

# Restart the app so the boot-time promote swaps in a staged database.
restart_app() {
	if [ "$DRIVER" = "cloudflare" ]; then
		# Nothing to restart: the site takes the database in one transaction, or stays as it is.
		cloudflare_data import "$REMOTE_DATA/incoming/db.sqlite3" ||
			die "'$APP' did not accept the database and is unchanged"
	elif [ "$DRIVER" = "ssh" ]; then
		[ -n "${RESTART_CMD:-}" ] ||
			die "Set RESTART_CMD (e.g. 'docker restart editable' or 'systemctl restart editable') so the staged database can be swapped in"
		# shellcheck disable=SC2029
		ssh "$DEPLOY_HOST" "$RESTART_CMD"
	else
		fly machine restart "$MID" -a "$APP"
	fi
}

# Backup names double as identifiers, so they must be unique even for two
# operations in the same second (a random suffix, not just seconds). They
# carry the app name so backups of multiple apps can share data-backups/.
# Timestamps are UTC in ISO 8601 basic format (20260712T143535Z) — filename-
# safe, and directly comparable to cloud restore points and fly logs.
timestamp() { printf '%s-%s-%04x' "$APP" "$(date -u +%Y%m%dT%H%M%SZ)" "$RANDOM"; }

# Consistent local DB snapshot to $1; verifies integrity + referenced assets.
snapshot_local_db() {
	local dest="$1"
	[ -f "$DATA_DIR_LOCAL/db.sqlite3" ] || die "No local database at $DATA_DIR_LOCAL/db.sqlite3"
	sqlite3 "$DATA_DIR_LOCAL/db.sqlite3" "VACUUM INTO '$dest'"
	[ "$(sqlite3 "$dest" 'PRAGMA integrity_check')" = "ok" ] || die "Local snapshot failed integrity_check"
	node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/check-assets.js" \
		"$dest" "$DATA_DIR_LOCAL/assets" || die "Local snapshot references missing assets"
}

list_local_assets() {
	ls -1 "$DATA_DIR_LOCAL/assets" 2>/dev/null | grep -E "$ASSET_RE" | sort || true
}

# ---- push: local -> remote -------------------------------------------------
cmd_push() {
	need_app push
	local yes="${1:-}"

	info "Validating local data…"
	snapshot_local_db "$TMP/push.db"

	[ "$yes" = "--yes" ] || confirm "Replace the database on '$APP' with your local one?"

	ensure_running
	mkdir -p "$BACKUP_DIR_LOCAL"
	local ts; ts="$(timestamp)"

	info "Backing up current remote database ($ts)…"
	remote prepare
	# Clear leftovers from any interrupted run — sftp put refuses to overwrite.
	remote clean-incoming
	remote backup "$ts" >/dev/null
	sftp_get "$REMOTE_DATA/backups/$ts.sqlite3" "$BACKUP_DIR_LOCAL/$ts.sqlite3"
	remote prune-backups "$KEEP_BACKUPS"

	info "Syncing assets (additive)…"
	# Push only the snapshot's working set (referenced originals and their
	# variant directories). Unreferenced local history must not be copied to a
	# deployment merely because it is still inside the local grace period.
	node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/check-assets.js" \
		--list-entries "$TMP/push.db" "$DATA_DIR_LOCAL/assets" | sort >"$TMP/local_assets"
	# The listing must provably succeed — a failed connection must not read
	# as an empty asset list (pull would silently miss media). list-assets
	# prints a '#' header, so success is never empty even with zero assets.
	remote_retry list-assets >"$TMP/remote_assets_raw" ||
		die "Could not list remote assets — try again in a moment"
	grep -v '^#' "$TMP/remote_assets_raw" | sort >"$TMP/remote_assets" || true
	comm -23 "$TMP/local_assets" "$TMP/remote_assets" >"$TMP/to_push" || true
	if [ -s "$TMP/to_push" ]; then
		info "  $(plural "$(wc -l <"$TMP/to_push" | tr -d ' ')" 'new asset entry' 'new asset entries')"
		# Keep macOS tar from embedding xattr headers that GNU tar on the server
		# warns about. COPYFILE_DISABLE also prevents AppleDouble sidecars.
		COPYFILE_DISABLE=1 tar --no-xattrs -czf "$TMP/assets.tgz" -C "$DATA_DIR_LOCAL/assets" --exclude '.DS_Store' -T "$TMP/to_push"
		sftp_put "$TMP/assets.tgz" "$REMOTE_DATA/incoming/assets.tgz"
		remote extract-assets
	else
		info "  assets already in sync"
	fi

	info "Staging database…"
	sftp_put "$TMP/push.db" "$REMOTE_DATA/incoming/db.sqlite3.part"
	remote promote-stage

	info "Swapping in the new database…"
	restart_app

	info "Verifying…"
	verify_remote "restore with: pnpm data:restore $ts --remote"

	echo
	echo "✓ Pushed to '$APP'. Undo with:"
	if [ "$DRIVER" != "ssh" ]; then
		echo "    pnpm data:restore $ts --remote -a $APP"
	else
		echo "    pnpm data:restore $ts --remote"
	fi
}

# ---- pull: remote -> local -------------------------------------------------
cmd_pull() {
	need_app pull

	if command -v lsof >/dev/null 2>&1 && lsof "$DATA_DIR_LOCAL/db.sqlite3" >/dev/null 2>&1; then
		die "Local database is open — stop the dev server before pulling."
	fi

	ensure_running
	mkdir -p "$BACKUP_DIR_LOCAL" "$DATA_DIR_LOCAL/assets"
	local ts; ts="$(timestamp)"

	info "Snapshotting remote database…"
	remote prepare
	# Clear leftovers from any interrupted run — VACUUM INTO and sftp put both
	# refuse to overwrite existing files.
	remote clean-incoming
	remote snapshot "$REMOTE_DATA/incoming/pull.db"
	sftp_get "$REMOTE_DATA/incoming/pull.db" "$TMP/pull.db"
	[ "$(sqlite3 "$TMP/pull.db" 'PRAGMA integrity_check')" = "ok" ] || die "Downloaded snapshot failed integrity_check"

	info "Syncing assets (additive)…"
	# The listing must provably succeed — a failed connection must not read
	# as an empty asset list (pull would silently miss media). list-assets
	# prints a '#' header, so success is never empty even with zero assets.
	remote_retry list-assets >"$TMP/remote_assets_raw" ||
		die "Could not list remote assets — try again in a moment"
	grep -v '^#' "$TMP/remote_assets_raw" | sort >"$TMP/remote_assets" || true
	list_local_assets >"$TMP/local_assets"
	comm -13 "$TMP/local_assets" "$TMP/remote_assets" >"$TMP/to_pull" || true
	if [ -s "$TMP/to_pull" ]; then
		info "  $(plural "$(wc -l <"$TMP/to_pull" | tr -d ' ')" 'new asset entry' 'new asset entries')"
		sftp_put "$TMP/to_pull" "$REMOTE_DATA/incoming/asset-list"
		remote tar-assets
		sftp_get "$REMOTE_DATA/incoming/assets.tgz" "$TMP/assets.tgz"
		tar -xzf "$TMP/assets.tgz" -C "$DATA_DIR_LOCAL/assets"
	else
		info "  assets already in sync"
	fi
	remote clean-incoming

	# Never install a database whose media isn't actually here.
	info "Validating pulled database against local assets…"
	node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/check-assets.js" \
		"$TMP/pull.db" "$DATA_DIR_LOCAL/assets" ||
		die "Pulled database references assets that are missing locally — nothing was installed"

	if [ -f "$DATA_DIR_LOCAL/db.sqlite3" ]; then
		info "Backing up current local database…"
		sqlite3 "$DATA_DIR_LOCAL/db.sqlite3" "VACUUM INTO '$BACKUP_DIR_LOCAL/local-$ts.sqlite3'"
	fi

	info "Swapping in pulled database…"
	rm -f "$DATA_DIR_LOCAL/db.sqlite3-wal" "$DATA_DIR_LOCAL/db.sqlite3-shm"
	mv "$TMP/pull.db" "$DATA_DIR_LOCAL/db.sqlite3"

	echo
	echo "✓ Pulled from '$APP'."
	if [ -f "$BACKUP_DIR_LOCAL/local-$ts.sqlite3" ]; then
		echo "  Previous local DB: $BACKUP_DIR_LOCAL/local-$ts.sqlite3"
	fi
}

# ---- restore: roll remote back to a backup ---------------------------------
cmd_restore_remote() {
	need_app "restore <name>"
	local name="" yes="" arg
	for arg in "$@"; do
		case "$arg" in
			--yes) yes="--yes" ;;
			--*) die "Unknown argument: $arg" ;;
			*) [ -z "$name" ] || die "Specify only one backup"; name="$arg" ;;
		esac
	done
	[ -n "$name" ] || die "Usage: pnpm data:restore <name> [--remote] [--yes]   (see: pnpm data:backups --remote)"
	name="${name%.sqlite3}"
	[[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "Invalid backup name"

	ensure_running
	[ "$yes" = "--yes" ] || confirm "Roll the database on '$APP' back to backup '$name'?"

	mkdir -p "$BACKUP_DIR_LOCAL"
	local ts; ts="$(timestamp)"
	info "Backing up current remote database before restore ($ts)…"
	remote prepare
	# Clear leftovers from any interrupted run — sftp put refuses to overwrite.
	remote clean-incoming
	remote backup "$ts" >/dev/null
	sftp_get "$REMOTE_DATA/backups/$ts.sqlite3" "$BACKUP_DIR_LOCAL/$ts.sqlite3"

	# remote_retry: a transient ssh failure returning an empty listing must
	# not read as "backup not on volume".
	local vol_backups
	vol_backups="$(remote_retry list-backups || true)"
	if printf '%s\n' "$vol_backups" | grep -qx "$name.sqlite3"; then
		info "Staging backup from remote volume…"
		remote stage-backup "$name"
	elif [ -f "$BACKUP_DIR_LOCAL/$name.sqlite3" ]; then
		info "Backup not on volume — staging from local mirror…"
		sftp_put "$BACKUP_DIR_LOCAL/$name.sqlite3" "$REMOTE_DATA/incoming/db.sqlite3.part"
		remote promote-stage
	else
		die "Backup '$name' not found on volume or in $BACKUP_DIR_LOCAL/"
	fi

	info "Swapping in the restored database…"
	restart_app

	info "Verifying…"
	local out
	out="$(remote_retry integrity)" ||
		die "Could not reach '$APP' to verify (the machine may still be coming up) — the restore itself succeeded; verify later with: pnpm data:verify --remote"
	printf '%s' "$out" | grep -qx 'ok' || die "Remote integrity_check failed"
	out="$(remote_retry check-assets)" || out=""
	printf '%s' "$out" | grep -q '^OK:' ||
		echo "Warning: restored DB references assets no longer on disk (past grace period?)"

	echo
	echo "✓ Restored '$APP' to '$name': $(remote summary 2>/dev/null | tr '\n' ' ' | sed 's/ $//')."
	echo "  The pre-restore state is backup '$ts'."
}

# ---- restore-cloud: point-in-time restore from the backup bucket -----------
cmd_restore_cloud() {
	need_app restore-cloud
	local at="" yes=""
	while [ $# -gt 0 ]; do
		case "$1" in
			--yes) yes="--yes" ;;
			--at)
				shift
				at="${1:-}"
				[ -n "$at" ] || die "--at requires an RFC3339 timestamp (e.g. 2026-07-10T15:00:00Z)"
				;;
			*) die "Unknown argument: $1   (usage: pnpm data:restore-cloud [--at <timestamp>] [--yes])" ;;
		esac
		shift
	done

	local what="database"
	if [ "$DRIVER" = "cloudflare" ]; then
		[ -n "$at" ] || die "Choose a time of the last 30 days with --at, such as 2026-07-10T15:00:00Z"
		what="content and uploads"
	fi

	ensure_running
	[ "$yes" = "--yes" ] || confirm "Roll the $what on '$APP' back to ${at:-the latest bucket state}?"

	mkdir -p "$BACKUP_DIR_LOCAL"
	local ts; ts="$(timestamp)"
	info "Backing up current remote database before restore ($ts)…"
	remote prepare
	remote clean-incoming
	remote backup "$ts" >/dev/null
	sftp_get "$REMOTE_DATA/backups/$ts.sqlite3" "$BACKUP_DIR_LOCAL/$ts.sqlite3"

	if [ "$DRIVER" = "cloudflare" ]; then
		info "Restoring content and uploads from Cloudflare's history (as of $at)…"
		local undo
		undo="pnpm data:restore-cloud --at $(remote restore-history "$at") -a $APP" || exit 1
		info "Verifying…"
		verify_remote "undo with: $undo"
		echo
		echo "✓ Restored '$APP' (as of $at): $(remote summary 2>/dev/null | tr '\n' ' ' | sed 's/ $//')."
		echo "  Undo with:"
		echo "    $undo"
		return
	fi

	info "Restoring database from bucket${at:+ (as of $at)}…"
	remote cloud-restore "$at"

	# A point-in-time database may reference assets already purged from the
	# volume (past the grace period) — fetch them from the bucket against the
	# staged database, before promoting, so the swap never goes live with
	# broken media. Success is judged by output: fly ssh does not reliably
	# propagate exit codes.
	info "Restoring referenced assets from bucket…"
	local assets_out
	assets_out="$(remote restore-assets "$REMOTE_DATA/incoming/db.sqlite3.part" 2>&1 || true)"
	printf '%s\n' "$assets_out"
	printf '%s' "$assets_out" | grep -q '^\[backup\] Restored state:' ||
		die "Could not restore the referenced assets — aborting before the database swap"

	remote promote-stage

	info "Swapping in the restored database…"
	restart_app

	info "Verifying…"
	verify_remote "roll back with: pnpm data:restore $ts --remote"

	echo
	echo "✓ Restored '$APP' from the bucket${at:+ (as of $at)}: $(remote summary 2>/dev/null | tr '\n' ' ' | sed 's/ $//')."
	echo "  The pre-restore state is backup '$ts'."
}

# ---- pull-cloud: rebuild the local data/ folder from the backup bucket -----
cmd_pull_cloud() {
	local at=""
	while [ $# -gt 0 ]; do
		case "$1" in
			--at)
				shift
				at="${1:-}"
				[ -n "$at" ] || die "--at requires an RFC3339 timestamp (e.g. 2026-07-12T13:00:00Z)"
				;;
			*) die "Unknown argument: $1   (usage: pnpm data:pull-cloud [--at <timestamp>])" ;;
		esac
		shift
	done

	# Prefer the project-local, version-pinned binary (pnpm litestream:install).
	PATH="$SCRIPT_DIR/../node_modules/.bin:$PATH"
	command -v litestream >/dev/null 2>&1 ||
		die "litestream is not installed — run: pnpm litestream:install"

	# Bucket credentials from the environment, falling back to .env.
	if [ -z "${BUCKET_NAME:-}" ] && [ -f .env ]; then
		set -a
		# shellcheck disable=SC1091
		. ./.env
		set +a
	fi
	[ -n "${BUCKET_NAME:-}" ] || die "Set BUCKET_NAME (and the AWS_* credentials) in .env or the environment"

	if command -v lsof >/dev/null 2>&1 && lsof "$DATA_DIR_LOCAL/db.sqlite3" >/dev/null 2>&1; then
		die "Local database is open — stop the dev server before pulling."
	fi

	mkdir -p "$BACKUP_DIR_LOCAL" "$DATA_DIR_LOCAL/assets"
	local ts; ts="$(date -u +%Y%m%dT%H%M%SZ)"

	info "Restoring database from bucket${at:+ (as of $at)}…"
	export DATA_DIR="$DATA_DIR_LOCAL"
	if [ -n "$at" ]; then
		litestream restore -config "$SCRIPT_DIR/litestream.yml" -timestamp "$at" -o "$TMP/cloud.db" "$DATA_DIR_LOCAL/db.sqlite3"
	else
		litestream restore -config "$SCRIPT_DIR/litestream.yml" -o "$TMP/cloud.db" "$DATA_DIR_LOCAL/db.sqlite3"
	fi
	[ "$(sqlite3 "$TMP/cloud.db" 'PRAGMA integrity_check')" = "ok" ] || die "Restored snapshot failed integrity_check"

	# Assets first, against the not-yet-installed database: if a referenced
	# asset can't be produced, nothing is installed and local data/ is untouched.
	info "Downloading referenced assets…"
	node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/restore-assets.js" "$TMP/cloud.db" ||
		die "Could not restore all referenced assets — nothing was installed"

	if [ -f "$DATA_DIR_LOCAL/db.sqlite3" ]; then
		info "Backing up current local database…"
		sqlite3 "$DATA_DIR_LOCAL/db.sqlite3" "VACUUM INTO '$BACKUP_DIR_LOCAL/local-$ts.sqlite3'"
	fi

	info "Swapping in restored database…"
	rm -f "$DATA_DIR_LOCAL/db.sqlite3-wal" "$DATA_DIR_LOCAL/db.sqlite3-shm"
	mv "$TMP/cloud.db" "$DATA_DIR_LOCAL/db.sqlite3"

	echo
	echo "✓ Restored local data/ from the bucket."
}

# ---- reset: reset the local database to fresh demo content -----------------
cmd_reset() {
	local yes="${1:-}"

	if command -v lsof >/dev/null 2>&1 && lsof "$DATA_DIR_LOCAL/db.sqlite3" >/dev/null 2>&1; then
		die "Local database is open — stop the dev server before resetting."
	fi

	[ "$yes" = "--yes" ] || confirm "Reset your local database to fresh demo content? (assets stay in place)"

	local ts; ts="$(date -u +%Y%m%dT%H%M%SZ)"
	if [ -f "$DATA_DIR_LOCAL/db.sqlite3" ]; then
		info "Backing up current local database…"
		mkdir -p "$BACKUP_DIR_LOCAL"
		sqlite3 "$DATA_DIR_LOCAL/db.sqlite3" "VACUUM INTO '$BACKUP_DIR_LOCAL/local-$ts.sqlite3'"
	fi

	# Only the database is reset. Assets stay in place: the pool is
	# content-addressed, and files the fresh database doesn't reference are
	# cleaned up by the grace-period sweep.
	rm -f "$DATA_DIR_LOCAL/db.sqlite3" "$DATA_DIR_LOCAL/db.sqlite3-wal" "$DATA_DIR_LOCAL/db.sqlite3-shm"

	echo
	echo "✓ Local database cleared. Start the dev server (pnpm dev) to get a freshly seeded site."
	if [ -f "$BACKUP_DIR_LOCAL/local-$ts.sqlite3" ]; then
		echo "  Previous database: $BACKUP_DIR_LOCAL/local-$ts.sqlite3"
	fi
}

cmd_backup() {
	[ "$#" -eq 0 ] || die "Usage: pnpm data:backup [--remote]"
	if [ "$TARGET_REMOTE" = true ]; then cmd_backup_remote; return; fi
	[ -f "$DATA_DIR_LOCAL/db.sqlite3" ] || die "No local database at $DATA_DIR_LOCAL/db.sqlite3"
	mkdir -p "$BACKUP_DIR_LOCAL"
	local backup_path="$BACKUP_DIR_LOCAL/local-$(date -u +%Y%m%dT%H%M%SZ)-$(printf '%04x' "$RANDOM").sqlite3"
	sqlite3 -cmd '.timeout 10000' "$DATA_DIR_LOCAL/db.sqlite3" "VACUUM INTO '$backup_path'"
	[ "$(sqlite3 "$backup_path" 'PRAGMA integrity_check')" = "ok" ] || die "Local backup failed integrity_check"
	echo "✓ Local backup: $backup_path"
}

cmd_backups() {
	[ "$#" -eq 0 ] || die "Usage: pnpm data:backups [--remote]"
	if [ "$TARGET_REMOTE" = true ]; then cmd_backups_remote; return; fi
	echo "Local backups in $BACKUP_DIR_LOCAL (includes remote mirrors):"
	local backup
	for backup in "$BACKUP_DIR_LOCAL"/*.sqlite3; do
		[ -f "$backup" ] || continue
		basename "$backup"
	done
}

cmd_verify() {
	[ "$#" -eq 0 ] || die "Usage: pnpm data:verify [--remote]"
	if [ "$TARGET_REMOTE" = true ]; then cmd_verify_remote; return; fi
	[ -f "$DATA_DIR_LOCAL/db.sqlite3" ] || die "No local database at $DATA_DIR_LOCAL/db.sqlite3"
	[ "$(sqlite3 "$DATA_DIR_LOCAL/db.sqlite3" 'PRAGMA integrity_check')" = "ok" ] || die "Local integrity_check failed"
	node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/check-assets.js" "$DATA_DIR_LOCAL/db.sqlite3" "$DATA_DIR_LOCAL/assets"
	echo "✓ Local database and assets are healthy ($DATA_DIR_LOCAL)."
}

cmd_restore() {
	if [ "$TARGET_REMOTE" = true ]; then cmd_restore_remote "$@"; return; fi
	local name="" yes="" arg
	for arg in "$@"; do
		case "$arg" in
			--yes) yes=--yes ;;
			--*) die "Unknown argument: $arg" ;;
			*) [ -z "$name" ] || die "Specify only one backup"; name="$arg" ;;
		esac
	done
	name="${name%.sqlite3}"
	[[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "Usage: pnpm data:restore <name> [--remote] [--yes] (see: pnpm data:backups)"
	[ -f "$BACKUP_DIR_LOCAL/$name.sqlite3" ] || die "Backup '$name' not found in $BACKUP_DIR_LOCAL/"
	if command -v lsof >/dev/null 2>&1 && lsof "$DATA_DIR_LOCAL/db.sqlite3" >/dev/null 2>&1; then
		die "Local database is open — stop the dev server before restoring."
	fi
	# Stage a consistent snapshot and verify it before replacing local data.
	sqlite3 "$BACKUP_DIR_LOCAL/$name.sqlite3" "VACUUM INTO '$TMP/restore.db'"
	[ "$(sqlite3 "$TMP/restore.db" 'PRAGMA integrity_check')" = "ok" ] || die "Backup failed integrity_check"
	node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/check-assets.js" "$TMP/restore.db" "$DATA_DIR_LOCAL/assets"
	[ "$yes" = "--yes" ] || confirm "Restore your local database ($DATA_DIR_LOCAL/db.sqlite3) from '$name'?"
	if [ -f "$DATA_DIR_LOCAL/db.sqlite3" ]; then cmd_backup; fi
	mkdir -p "$DATA_DIR_LOCAL"
	rm -f "$DATA_DIR_LOCAL/db.sqlite3-wal" "$DATA_DIR_LOCAL/db.sqlite3-shm"
	mv "$TMP/restore.db" "$DATA_DIR_LOCAL/db.sqlite3"
	echo "✓ Restored local database from '$name'."
}

cmd_backup_remote() {
	need_app backup
	ensure_running
	mkdir -p "$BACKUP_DIR_LOCAL"
	local ts; ts="$(timestamp)"
	remote prepare
	remote backup "$ts" >/dev/null
	sftp_get "$REMOTE_DATA/backups/$ts.sqlite3" "$BACKUP_DIR_LOCAL/$ts.sqlite3"
	remote prune-backups "$KEEP_BACKUPS"
	local place="remote volume + "
	[ "$DRIVER" != "cloudflare" ] || place=""
	echo "✓ Backup '$ts' ($place$BACKUP_DIR_LOCAL/$ts.sqlite3)"
}

cmd_translations() {
	[ "$#" -eq 0 ] || die "Usage: pnpm data:translations [--remote]"
	if [ "$TARGET_REMOTE" = false ]; then
		[ -f "$DATA_DIR_LOCAL/db.sqlite3" ] || die "No local database at $DATA_DIR_LOCAL/db.sqlite3"
		info "Local translations ($DATA_DIR_LOCAL/db.sqlite3)"
		node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/translations.js" "$DATA_DIR_LOCAL/db.sqlite3" list
		return
	fi
	need_app translations
	ensure_running
	info "Remote translations on '$APP'"
	remote translations
}

cmd_purge_translations() {
	local language="" yes="" remote_mode="$TARGET_REMOTE" out arg
	for arg in "$@"; do
		case "$arg" in
			--yes) yes=--yes ;;
			--*) die "Unknown argument: $arg" ;;
			*) [ -z "$language" ] || die "Specify only one language"; language="$arg" ;;
		esac
	done
	[[ "$language" =~ ^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$ ]] ||
		die "Usage: pnpm data:purge-translations <language> [--remote] [--yes]"
	if [ "$remote_mode" = false ]; then
		cmd_translations
		[ "$yes" = "--yes" ] || confirm "Permanently delete all '$language' translations in your local database ($DATA_DIR_LOCAL/db.sqlite3)?"
		cmd_backup
		node --disable-warning=ExperimentalWarning "$SCRIPT_DIR/translations.js" "$DATA_DIR_LOCAL/db.sqlite3" purge "$language" --yes
		return
	fi
	need_app purge-translations
	ensure_running
	info "Remote translations on '$APP'"
	remote translations
	[ "$yes" = "--yes" ] || confirm "Permanently delete all '$language' translations on '$APP'?"
	cmd_backup_remote
	out="$(remote purge-translations "$language" 2>&1)" || die "$out"
	printf '%s\n' "$out"
	[[ "$out" == *"OK: purged $language translations"* ]] || die "Purge was not confirmed by the server; inspect its output before retrying."
}

cmd_backups_remote() {
	need_app backups
	if [ "$DRIVER" = "cloudflare" ]; then
		echo "Backups of '$APP' in $BACKUP_DIR_LOCAL:"
		(cd "$BACKUP_DIR_LOCAL" 2>/dev/null && ls -1t "$APP"-*.sqlite3 2>/dev/null) || true
		return
	fi
	ensure_running
	echo "Remote backups on '$APP':"
	remote list-backups
}

# ---- verify: health-check the deployment ------------------------------------
cmd_verify_remote() {
	need_app verify
	ensure_running
	info "Verifying '$APP'…"
	verify_remote "list restore points with: pnpm data:backups --remote"
	echo "✓ '$APP' is healthy: $(remote summary 2>/dev/null | tr '\n' ' ' | sed 's/ $//')."
}

cmd_cloud_snapshots() {
	need_app cloud-snapshots
	if [ "$DRIVER" = "cloudflare" ]; then
		echo "Cloudflare keeps every change of the last 30 days — restore any time with: pnpm data:restore-cloud --at <timestamp>"
		return
	fi
	ensure_running
	echo "Restore points for '$APP', oldest first — restore one with restore-cloud/pull-cloud --at <timestamp>."
	echo "Older points get consolidated over time: recent history is fine-grained, old history coarser."
	remote cloud-snapshots
}

usage() {
	cat <<'EOF'
Data commands (via pnpm; arguments are forwarded directly):

  pnpm data:pull                            copy the live site's data to your machine
  pnpm data:push [--yes]                    replace the live site's data with your local state
  pnpm data:backup [--remote]               snapshot the local or remote database
  pnpm data:backups [--remote]              list local or remote snapshots
  pnpm data:restore <name> [--remote] [--yes] restore a local or remote snapshot
  pnpm data:cloud-snapshots                 list restore points in the backup bucket
  pnpm data:restore-cloud [--at <ts>] [--yes] roll the live site back to a point in time
  pnpm data:pull-cloud [--at <ts>]          rebuild local data/ from the backup bucket
  pnpm data:translations [--remote]         list stored languages (local by default)
  pnpm data:purge-translations <lang> [--remote] [--yes]
                                           back up, then purge a language without restarting
  pnpm data:verify [--remote]               health-check the local or remote database + assets
  pnpm data:reset [--yes]                   reset local database to fresh demo content (assets stay)
  pnpm litestream:install                   one-time local setup for the cloud commands

Maintenance commands default to local data/. Add --remote to target a deployment.
The remote target comes from DEPLOY_HOST in .env (any VPS over plain ssh), else from
ORIGIN in wrangler.jsonc (Cloudflare Workers) or app in fly.toml (Fly.io, override
with: -a <app>), whichever is filled in — see README → Deploy.
Local backups start with local-. Remote snapshot names (<name>) look like my-site-20260712T143535Z-3f2a (file extension optional) — list them with data:backups.
Timestamps (<ts>) are RFC3339 UTC, e.g. 2026-07-12T14:35:35Z — list them with data:cloud-snapshots.
See README → Backup, sync & recovery for details.
EOF
}

case "${1:-}" in
	push) shift; cmd_push "${1:-}" ;;
	pull) cmd_pull ;;
	restore) shift; cmd_restore "$@" ;;
	restore-cloud) shift; cmd_restore_cloud "$@" ;;
	pull-cloud) shift; cmd_pull_cloud "$@" ;;
	backup) shift; cmd_backup "$@" ;;
	backups) shift; cmd_backups "$@" ;;
	translations) shift; cmd_translations "$@" ;;
	purge-translations) shift; cmd_purge_translations "$@" ;;
	cloud-snapshots) cmd_cloud_snapshots ;;
	verify) shift; cmd_verify "$@" ;;
	reset) shift; cmd_reset "${1:-}" ;;
	help) usage ;;
	*) usage >&2; exit 2 ;;
esac
