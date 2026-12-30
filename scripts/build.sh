#!/bin/sh
# Builds the program twice: the real one, and one whose days last four seconds for test networks.
# Solana takes new programs only in the format v3, so this needs the tools of version 4 or later. SOLANA_BIN names another folder with them.
set -e
cd "$(dirname "$0")/.."
export PATH="${SOLANA_BIN:-$HOME/.local/share/solana/install/active_release/bin}:$HOME/.cargo/bin:$PATH"
mkdir -p target/programs
cargo-build-sbf --arch v3 --manifest-path programs/onefold/Cargo.toml --sbf-out-dir target/deploy -j 4
cp target/deploy/onefold.so target/programs/onefold.so
if [ "$1" = both ]; then
  cargo-build-sbf --arch v3 --manifest-path programs/onefold/Cargo.toml --sbf-out-dir target/deploy-short --features short-days -j 4
  cp target/deploy-short/onefold.so target/programs/onefold-short-days.so
fi
ls -l target/programs
