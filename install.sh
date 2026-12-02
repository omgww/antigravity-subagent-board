#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GEMINI_CONFIG="${HOME}/.gemini/config"
PLUGINS_DIR="${GEMINI_CONFIG}/plugins"
TARGET_DIR="${PLUGINS_DIR}/antigravity-subagent-board"
PERSONAS_DIR="${GEMINI_CONFIG}/subagent-board-personas"

mkdir -p "${PLUGINS_DIR}" "${PERSONAS_DIR}"

if [ "${1:-}" = "--link" ]; then
  if [ -L "${TARGET_DIR}" ] || [ -e "${TARGET_DIR}" ]; then
    rm -rf "${TARGET_DIR}"
  fi
  ln -s "${REPO_ROOT}" "${TARGET_DIR}"
  echo "Mounted (symlink): ${TARGET_DIR} -> ${REPO_ROOT}"
else
  if [ -L "${TARGET_DIR}" ]; then
    rm -f "${TARGET_DIR}"
  fi
  mkdir -p "${TARGET_DIR}/assets" "${TARGET_DIR}/sidecars"
  rm -rf \
    "${TARGET_DIR}/assets/personas" \
    "${TARGET_DIR}/assets/starter-personas" \
    "${TARGET_DIR}/assets/preview.png" \
    "${TARGET_DIR}/sidecars/board/tests" \
    "${TARGET_DIR}/.github" \
    "${TARGET_DIR}/.gitignore" \
    "${TARGET_DIR}/.gitattributes"

  for f in plugin.json LICENSE README.md README.zh-TW.md install.ps1 install.sh; do
    if [ -f "${REPO_ROOT}/${f}" ]; then
      cp "${REPO_ROOT}/${f}" "${TARGET_DIR}/"
    fi
  done
  cp "${REPO_ROOT}/assets/logo.svg" "${TARGET_DIR}/assets/"
  cp -R "${REPO_ROOT}/assets/personas" "${REPO_ROOT}/assets/starter-personas" "${TARGET_DIR}/assets/"
  cp -R "${REPO_ROOT}/sidecars/board" "${TARGET_DIR}/sidecars/"
  rm -rf "${TARGET_DIR}/sidecars/board/tests"
  chmod +x "${TARGET_DIR}/install.sh"
  echo "Installed (copy): ${TARGET_DIR}"
fi

echo "Custom personas folder: ${PERSONAS_DIR}"
echo "Next: open Antigravity Customizations and enable 'Subagent Board' (antigravity-subagent-board)."
