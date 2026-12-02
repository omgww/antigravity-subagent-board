#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GEMINI_CONFIG="${HOME}/.gemini/config"
PLUGINS_DIR="${GEMINI_CONFIG}/plugins"
TARGET_DIR="${PLUGINS_DIR}/antigravity-subagent-board"
PERSONAS_DIR="${GEMINI_CONFIG}/subagent-board-personas"

mkdir -p "${PLUGINS_DIR}" "${PERSONAS_DIR}"

if [ -L "${TARGET_DIR}" ] || [ -e "${TARGET_DIR}" ]; then
  rm -rf "${TARGET_DIR}"
fi

ln -s "${REPO_ROOT}" "${TARGET_DIR}"

echo "Mounted: ${TARGET_DIR} -> ${REPO_ROOT}"
echo "Custom personas folder: ${PERSONAS_DIR}"
echo "Next: open Antigravity Customizations and enable 'Subagent Board' (antigravity-subagent-board)."
