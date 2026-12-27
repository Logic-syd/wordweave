#!/usr/bin/env bash
# Netlify runs this before installing dependencies. Only exit 0 to skip.
base=${CACHED_COMMIT_REF:-}
head=${COMMIT_REF:-}
sha='^[0-9a-f]{40}$'

# On a clean build Netlify can supply the same SHA for both refs.
if [[ ! $base =~ $sha || ! $head =~ $sha || $base == "$head" ||
      $(git rev-parse --verify HEAD 2>/dev/null) != "$head" ]]; then
  echo "Build website: no usable cached comparison."
  exit 1
fi

# Exclude only paths outside the deployed site. The scheduled function imports
# daily-clock.mjs and daily-schedule.mjs, so keep daily script globs TS-only.
skip_paths=(
  'extension/**' 'docs/**' 'tests/**' '.github/**' '*.md'
  'playwright.config.ts' 'playwright.ci.config.ts' 'vitest*.config.mts'
  'tsconfig.daily.json' 'tsconfig.web.json'
  'scripts/ci-scope.mjs' 'scripts/check-branches.mjs'
  'scripts/daily-*.ts' 'scripts/astra-*.ts' 'scripts/weekly-*.ts' 'scripts/weekly/**'
  'scripts/prepare-daily.ts' 'scripts/inspect-daily.ts'
  'scripts/test-daily-offline.mjs' 'scripts/check-daily-publication.mjs'
  'scripts/daily-bugs.mjs' 'scripts/daily-regressions.mjs'
)
exclude=()
for path in "${skip_paths[@]}"; do
  exclude+=(":(top,glob,exclude)$path")
done

# Compare both trees, including deleted paths when a file moves out of the site.
git diff --quiet --no-renames --no-ext-diff "${base}^{commit}" "$head" \
  -- :/ "${exclude[@]}" 2>/dev/null
case $? in
  0) echo "Skip website: no deployment inputs changed."; exit 0 ;;
  1) echo "Build website: deployment inputs changed." ;;
  *) echo "Build website: could not compare Git trees." ;;
esac
exit 1
