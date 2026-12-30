#!/bin/sh
# Builds the program twice: the real one, and one whose days last four seconds for test networks.
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
mkdir -p target/programs
cargo-build-sbf --manifest-path programs/onefold/Cargo.toml --sbf-out-dir target/deploy -j 4
cp target/deploy/onefold.so target/programs/onefold.so
if [ "$1" = both ]; then
  cargo-build-sbf --manifest-path programs/onefold/Cargo.toml --sbf-out-dir target/deploy-short --features short-days -j 4
  cp target/deploy-short/onefold.so target/programs/onefold-short-days.so
fi
ls -l target/programs
