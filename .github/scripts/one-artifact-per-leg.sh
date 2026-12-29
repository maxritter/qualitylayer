#!/usr/bin/env bash
# Copies what one leg of a matrix job uploaded: the only folder <downloads>/<name>-<attempt>.
# "Re-run failed jobs" repeats only the legs that failed, so the legs of one run can come from
# different attempts. A leg that left two uploads was repeated after it had succeeded; which one
# the other files belong to is then not certain, so it is refused.
set -euo pipefail
[ "$#" -eq 3 ] || { echo "usage: one-artifact-per-leg.sh <downloads> <name> <destination>"; exit 2; }
shopt -s nullglob
found=("$1/$2"-*)
if [ "${#found[@]}" -ne 1 ] || ! [[ "${found[0]##*/"$2"-}" =~ ^[1-9][0-9]*$ ]]; then
  echo "::error::Expected one upload of $2 in this run, found ${#found[@]}. Start a new stage run."
  exit 1
fi
mkdir -p "$3"
cp -R "${found[0]}/." "$3/"
