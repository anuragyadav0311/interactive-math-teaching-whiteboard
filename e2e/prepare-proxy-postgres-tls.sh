#!/usr/bin/env bash
# Generates throw-away credentials for the isolated production proxy CI job.
set -euo pipefail
umask 077

directory=${1:?supply a new fixture directory}
test ! -e "$directory"
mkdir -p "$directory"/{ca,server}
trap 'rm -f -- "$directory/ca.key" "$directory/server.csr" "$directory/server.ext"' EXIT

openssl req -x509 -newkey rsa:2048 -nodes -days 1 -sha256 \
  -subj '/CN=InkPlot disposable proxy CI root' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout "$directory/ca.key" -out "$directory/ca/ca.crt" 2>/dev/null
openssl req -new -newkey rsa:2048 -nodes -sha256 -subj '/CN=postgres' \
  -keyout "$directory/server/server.key" -out "$directory/server.csr" 2>/dev/null
cat > "$directory/server.ext" <<'TLS'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:postgres
TLS
openssl x509 -req -days 1 -sha256 -CA "$directory/ca/ca.crt" \
  -CAkey "$directory/ca.key" -set_serial 1 \
  -extfile "$directory/server.ext" -in "$directory/server.csr" \
  -out "$directory/server/server.crt"
openssl verify -purpose sslserver -verify_hostname postgres \
  -CAfile "$directory/ca/ca.crt" "$directory/server/server.crt"
