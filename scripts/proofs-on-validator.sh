#!/bin/sh
# Runs the four proofs on a real local validator with the real Meteora programs. Stops the validator afterwards.
set -e
cd "$(dirname "$0")/.."
# The full pool program needs a newer validator than most machines have; a copy lives next to the test programs.
export PATH="$HOME/.onefold-dev/agave/solana-release/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"
dev="$HOME/.onefold-dev"
scripts/fetch-programs.sh
admin="$dev/test-wallets/admin-keypair.json"
[ -f "$admin" ] || solana-keygen new --no-bip39-passphrase -s -o "$admin" >/dev/null
program=$(node -p 'JSON.parse(require("fs").readFileSync("config/network.json")).program')
ledger="$dev/ledger"
rm -rf "$ledger"
solana-test-validator --ledger "$ledger" --reset --quiet --rpc-port 8899 --bind-address 127.0.0.1 \
  --upgradeable-program "$program" "target/programs/${PROGRAM:-onefold-short-days}.so" "$(solana-keygen pubkey "$admin")" \
  --bpf-program dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN "$dev/programs/dbc.so" \
  --bpf-program cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG "$dev/programs/dammv2.so" \
  --bpf-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s "$dev/programs/metadata.so" \
  --account A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck "$dev/programs/full-config.json" >"$dev/validator.log" 2>&1 &
validator=$!
stop() { code=$?; trap - EXIT INT TERM; kill $validator 2>/dev/null; wait $validator 2>/dev/null || true; rm -rf "$ledger"; exit $code; }
trap stop EXIT INT TERM
for _ in $(seq 60); do curl -s http://127.0.0.1:8899/health 2>/dev/null | grep -q ok && break; sleep 0.5; done
sleep 2
ADMIN="$admin" node "${1:-tests/proofs.ts}" --validator
