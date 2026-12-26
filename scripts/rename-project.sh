#!/usr/bin/env bash
#
# rename-project.sh — replace the LiteStack template identity (liteend-go / litefront /
# LiteFront) with a new project identity across the submodules.
#
# Run this ONCE on a freshly derived project, BEFORE deps install / `docker compose up`.
# Once the template tokens are gone, re-running is a no-op. Not so when the new name or
# brand contains the old one ("LiteFront Pro"): a second run would replace inside it.
#
# Usage:
#   scripts/rename-project.sh --name <machine-name> [--display "<Brand>"] \
#                             [--repo-owner <git-owner>] [--dry-run]
#
#   --name        Machine name: lowercase, [a-z0-9-], starts with a letter.
#                 Used for the frontend npm package name and the theme key as it is, and
#                 with a suffix for everything Docker names: <name>-api for the backend,
#                 <name>-web for the frontend (images, network, proxy aliases).
#   --display     Human brand word (default: Title-Cased --name). Replaces "LiteFront"
#                 in PWA manifest, page <title>s, meta tags, and the header.
#                 Keep it a brand word — surrounding " App" / " | " suffixes are preserved.
#                 It lands in JSON, TypeScript strings and a test's regex, so characters
#                 with a meaning there are refused; & ' . - and any alphabet are fine.
#   --repo-owner  If set, rewrites demo refs uxname/litefront and uxname/liteend-go on the
#                 home page to <repo-owner>/<name>, AND rewrites the backend Go module path
#                 (github.com/uxname/liteend-go → github.com/<repo-owner>/<name>) across
#                 go.mod, every backend *.go import, the backend *.yml configs that
#                 reference it (.golangci.yml, gqlgen.yml, .testcoverage.yml, Taskfile.yml)
#                 and the Dockerfile (its `-ldflags -X` stamps version and build time).
#                 Omit to leave all of them untouched.
#   --dry-run     Show every match that would change; mutate nothing.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

NAME=""
DISPLAY=""
REPO_OWNER=""
DRY_RUN=0

die() { echo "error: $*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --name)       NAME="${2:-}"; shift 2 ;;
    --display)    DISPLAY="${2:-}"; shift 2 ;;
    --repo-owner) REPO_OWNER="${2:-}"; shift 2 ;;
    --dry-run)    DRY_RUN=1; shift ;;
    -h|--help)    grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)            die "unknown argument: $1" ;;
  esac
done

[[ -n "$NAME" ]] || die "--name is required"
[[ "$NAME" =~ ^[a-z][a-z0-9-]*$ ]] || die "--name must be lowercase [a-z0-9-] and start with a letter (got: $NAME)"

# Default display: Title-Case the machine name (my-app -> My App).
if [[ -z "$DISPLAY" ]]; then
  DISPLAY="$(echo "$NAME" | sed -E 's/(^|-)([a-z])/\1\u\2/g; s/-/ /g')"
fi

# Everything is checked before the first write: a bad value would leave broken files behind.
bad_display='[]["\/`{}<>+*?()$^|[:cntrl:]]'
[[ ! "$DISPLAY" =~ $bad_display ]] || die "--display must not contain any of \" \\ / \` { } < > + * ? ( ) [ ] \$ ^ | or a line break (got: $DISPLAY)"
[[ -z "$REPO_OWNER" || "$REPO_OWNER" =~ ^[A-Za-z0-9~][A-Za-z0-9._/-]*$ ]] || die "--repo-owner must be the owner part of the repository URL, e.g. acme or acme/team (got: $REPO_OWNER)"

# An empty submodule folder has no tokens and would read as "already renamed". The
# prototype counts while .gitmodules still names it.
SUBMODULES=(backend frontend)
if git config -f "$ROOT/.gitmodules" --get submodule.protokit.path >/dev/null 2>&1; then SUBMODULES+=(protokit); fi
for d in "${SUBMODULES[@]}"; do
  [[ -e "$ROOT/$d/.git" ]] || die "$d/ is not checked out, nothing was renamed; run: git submodule update --init --recursive"
done

echo "Project rename:"
echo "  name (machine): $NAME"
echo "  display (brand): $DISPLAY"
[[ -n "$REPO_OWNER" ]] && echo "  repo owner: $REPO_OWNER"
[[ "$DRY_RUN" == 1 ]] && echo "  MODE: dry-run (no files changed)"
echo

changed=0
# replace_in <relative-file> <literal-from> <to>: the one edit this script makes.
replace_in() {
  local path="$ROOT/$1" matches
  [[ -f "$path" ]] || return 0
  matches="$(grep -nF -- "$2" "$path")" || return 0
  changed=1
  if [[ "$DRY_RUN" == 1 ]]; then
    echo "WOULD edit $1  ($2 -> $3):"
    echo "$matches" | sed 's/^/    /'
  else
    # from/to go through the environment, so they are NEVER interpolated into the perl
    # program: \Q\E quotes the pattern, $ENV{RP_TO} is a plain string — '/', '$' are safe.
    RP_FROM="$2" RP_TO="$3" perl -i -pe 's/\Q$ENV{RP_FROM}\E/$ENV{RP_TO}/g' "$path"
    echo "edited $1  ($2 -> $3)"
  fi
}
# replace_all <submodule> <literal-from> <to> [git pathspec...]: replace_in over every
# tracked file that has the token. SEARCHED, not kept by hand: a fixed list drifts, and
# every drift so far left a template string in a derived project. `git grep` and not
# `grep -r`: build output (coverage/, .output/ …) is out without a directory list.
replace_all() {
  local dir="$1" from="$2" to="$3" file
  shift 3
  while IFS= read -r file; do
    replace_in "$dir/$file" "$from" "$to"
  done < <(git -C "$ROOT/$dir" grep -lF -e "$from" -- "${@:-.}")
}

# Machine identity (exact, anchored where ambiguous). The lock carries the name too, and
# the first run uses `npm ci`, which — unlike `npm install` — will not quietly align it.
replace_in frontend/package.json '"name": "litefront"' "\"name\": \"$NAME\""
replace_in frontend/package-lock.json '"name": "litefront"' "\"name\": \"$NAME\""
# Docker identity. In the compose files EVERY occurrence of the token is the brand
# (network, image, proxy alias, RedisInsight connection), so a plain replace is safe. The
# two sides get different names: they share one registry, one tag and one proxy network,
# where equal names would overwrite each other's image and answer for each other.
for f in docker-compose.yml docker-compose.prod.yml; do
  replace_in "backend/$f" liteend "$NAME-api"
  replace_in "frontend/$f" litefront "$NAME-web"
done
# Image refs in the docker:build / docker:push wrappers. Anchored with the ":" so the Go
# module path (liteend-go) stays with the module rewrite below.
replace_in backend/Taskfile.yml liteend: "$NAME-api:"
replace_in frontend/package.json litefront: "$NAME-web:"
# The theme key: the store, the pre-paint script in __root.tsx (missed, dark-mode users
# get a flash of the light theme) and the e2e specs that seed localStorage.
replace_all frontend litefront-theme "$NAME-theme" ':!*.md'

# Brand identity (the surrounding text stays). `generated` is excluded here and only here:
# generated frontend types carry no brand word, while the Go module rewrite below must NOT
# skip generated files.
replace_all frontend LiteFront "$DISPLAY" . ':!src/generated' ':!*.svg'
# An SVG is XML, where a bare & makes the whole image unreadable.
replace_all frontend LiteFront "$(sed 's/&/\&amp;/g' <<<"$DISPLAY")" '*.svg'
# The prototype carries the brand too (brand.ts, index.html) while it exists — a product
# may have removed it (docs/adr/0011). Only prototype/: protokit's README credits
# LiteFront by name, which is not the brand.
if [[ -d "$ROOT/protokit/prototype" ]]; then
  replace_all protokit LiteFront "$DISPLAY" prototype ':!prototype/src/generated'
fi

if [[ -n "$REPO_OWNER" ]]; then
  # The footer's GitHub link, the install command the landing page copies, and its test.
  replace_all frontend uxname/litefront "$REPO_OWNER/$NAME" ':!*.md'

  # Backend Go module path: it prefixes every internal import, and the configs name it too
  # (.golangci.yml, gqlgen.yml, .testcoverage.yml, Taskfile.yml, the Dockerfile's
  # `-ldflags -X`, where a miss only leaves the version empty). The token omits
  # "github.com/": .testcoverage.yml carries the path regex-escaped (github\.com/…).
  OLD_MODULE="uxname/liteend-go"
  NEW_MODULE="$REPO_OWNER/$NAME"
  replace_all backend "$OLD_MODULE" "$NEW_MODULE" go.mod '*.go' '*.yml' '*Dockerfile*'
  # gqlgen also writes the module path into generated identifiers, encoded:
  # github.com/uxname/liteend-go/internal/db/sqlc becomes githubᚗcomᚋuxnameᚋliteendᚑgoᚋ…
  # (pkgReplacer in gqlgen's codegen/templates/templates.go). Missed, the generated code
  # no longer matches what `task gen` writes and `task gen:check` fails the first commit.
  gqlgen_enc() { local s="$1"; s="${s//\//ᚋ}"; s="${s//./ᚗ}"; s="${s//-/ᚑ}"; s="${s//\~/א}"; printf '%s' "$s"; }
  replace_all backend "$(gqlgen_enc "$OLD_MODULE")" "$(gqlgen_enc "$NEW_MODULE")" '*.go'
  # The new path can sort differently among the imports (an owner after "vektah"), and
  # `task gen:check` compares the order too.
  if [[ "$DRY_RUN" == 0 && "$changed" == 1 ]]; then
    if command -v gofmt >/dev/null; then
      gofmt -w "$ROOT/backend"
    else
      echo "gofmt not found: run 'task gen' in backend/ before the first commit"
    fi
  fi
fi

echo
if [[ "$changed" == 0 ]]; then
  echo "No template tokens found — already renamed or nothing to do."
else
  [[ "$DRY_RUN" == 1 ]] && echo "Dry-run complete." || echo "Rename complete. Next: deps install (scripts/setup.sh), then verify with scripts/doctor.sh."
fi
