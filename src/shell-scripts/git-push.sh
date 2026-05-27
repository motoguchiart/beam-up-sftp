#!/usr/bin/env bash
#
# git-push.sh — Stage all changes, commit, and push main to origin.
#
# Usage:
#   ./git-push.sh                        # commits with default message
#   ./git-push.sh "your commit message"  # commits with custom message
#
# Exit codes:
#   0  Success
#   1  Not a git repository / nothing to commit / push failed

set -euo pipefail

DEFAULT_MSG="chore: auto-commit changes"
COMMIT_MSG="${1:-$DEFAULT_MSG}"

# Ensure we're inside a git repo
if ! git rev-parse --is-inside-work-tree &>/dev/null; then
  echo "Error: not a git repository." >&2
  exit 1
fi

# Stage everything (new, modified, deleted)
git add -A

# Bail out if there's nothing to commit
if git diff --cached --quiet; then
  echo "Nothing to commit — working tree clean."
  exit 0
fi

# Commit
git commit -m "$COMMIT_MSG"

# Push main to origin
git push origin main
