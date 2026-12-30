#!/bin/sh
# Copies the real programs that Onefold builds on from mainnet, for local tests. Reads only.
set -e
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
to="$HOME/.onefold-dev/programs"
node="${SOLANA_NODE:-https://api.mainnet-beta.solana.com}"
mkdir -p "$to"
for pair in dbc:dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN dammv2:cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG metadata:metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s; do
  [ -f "$to/${pair%%:*}.so" ] || solana program dump -u "$node" "${pair##*:}" "$to/${pair%%:*}.so"
done
[ -f "$to/full-config.json" ] || solana account -u "$node" A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck --output json -o "$to/full-config.json"
