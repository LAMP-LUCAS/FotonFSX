#!/usr/bin/env python3
"""
vault_read.py - Leitura do cofre BYOK compartilhado para serviços Python.

Lê .cache/keys.local.json (AES-256-GCM) e resolve secretRef.
Chave de cifragem: FOTON_VAULT_KEY (base64, 32 bytes) ou .cache/vault.key (0600).

Uso:
  python vault_read.py list          # lista chaves (máscara, nunca valores)
  python vault_read.py get NOME      # imprime o valor descriptografado (uso local do serviço)
  python vault_read.py resolve REF   # resolve secretRef: nome ou lista JSON de nomes

Nunca grava segredos. Valores saem apenas em `get`/`resolve`, para consumo local do serviço
que precisa do segredo (BYOK). O cofre segue o mesmo formato gravado por vault.mjs (Node).
"""
import sys
import os
import json
import base64
import pathlib

try:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    HAVE_CRYPTO = True
except Exception:  # pragma: no cover - depende do ambiente alvo
    HAVE_CRYPTO = False

HERE = pathlib.Path(__file__).resolve().parent          # source-kernel/scripts
VAULT = HERE.parent / '.cache' / 'keys.local.json'
KEYFILE = HERE.parent / '.cache' / 'vault.key'


def load_key():
    env = os.environ.get('FOTON_VAULT_KEY')
    if env:
        buf = base64.b64decode(env)
        if len(buf) == 32:
            return buf
    if KEYFILE.exists():
        buf = base64.b64decode(KEYFILE.read_text(encoding='utf-8').strip())
        if len(buf) == 32:
            return buf
    raise SystemExit(
        'chave do cofre nao encontrada: defina FOTON_VAULT_KEY (base64 32 bytes) '
        'ou crie .cache/vault.key com 32 bytes em base64'
    )


def load_raw_doc():
    """Le o arquivo do cofre. v2 cifrado ou v1 claro (legado)."""
    if not VAULT.exists():
        return {'version': 2, 'alg': 'aes-256-gcm', 'data': None, 'keys': {}}
    raw = json.loads(VAULT.read_text(encoding='utf-8'))
    if raw.get('version') == 2:
        return raw
    if raw.get('version') == 1 and isinstance(raw.get('keys'), dict):
        return {'version': 1, 'keys': raw['keys']}
    return {'version': 2, 'alg': 'aes-256-gcm', 'data': None, 'keys': {}}


def decrypt_keys(key, raw):
    """Devolve dict {nome: valor_claro} a partir do documento do cofre."""
    if raw.get('version') == 1:
        return dict(raw.get('keys') or {})
    if not HAVE_CRYPTO:
        raise SystemExit('biblioteca cryptography nao instalada: impossivel descriptografar o cofre v2')
    doc = raw
    if not (doc.get('alg') == 'aes-256-gcm' and doc.get('data')):
        return {}
    aesgcm = AESGCM(key)
    iv = base64.b64decode(doc['iv'])
    tag = base64.b64decode(doc['authTag'])
    ct = base64.b64decode(doc['data'])
    plaintext = aesgcm.decrypt(iv, ct + tag, None)
    parsed = json.loads(plaintext)
    return dict(parsed.get('keys') or {})


def values_map(key, raw):
    keys = decrypt_keys(key, raw)
    out = {}
    for name, entry in keys.items():
        if isinstance(entry, str):
            out[name] = entry  # v1 claro
        elif isinstance(entry, dict):
            out[name] = entry.get('value')  # v2
        else:
            out[name] = None
    return out


def masked_list(key, raw):
    vals = values_map(key, raw)
    keys = decrypt_keys(key, raw)
    out = {}
    for name in keys:
        v = vals.get(name)
        present = isinstance(v, str) and len(v) > 0
        entry = keys[name]
        updated = entry.get('updated_at') if isinstance(entry, dict) else None
        out[name] = {
            'present': present,
            'length': len(v) if present else 0,
            'updated_at': updated or '-',
            'masked': '***' if present else '-',
        }
    return out


def main(argv):
    if len(argv) < 2:
        print('Uso: python vault_read.py list | get NOME | resolve REF')
        return 2
    cmd = argv[1]
    key = load_key()
    raw = load_raw_doc()
    if cmd == 'list':
        for name, info in masked_list(key, raw).items():
            print(f"{name}\tpresent={info['present']}\tlen={info['length']}\tupdated={info['updated_at']}\tmasked={info['masked']}")
        return 0
    if cmd == 'get':
        if len(argv) < 3:
            print('uso: python vault_read.py get NOME')
            return 2
        vals = values_map(key, raw)
        print(vals.get(argv[2], ''))
        return 0
    if cmd == 'resolve':
        if len(argv) < 3:
            print('uso: python vault_read.py resolve REF')
            return 2
        ref = argv[2]
        try:
            candidates = json.loads(ref) if ref.startswith('[') else [ref]
        except Exception:
            candidates = [ref]
        vals = values_map(key, raw)
        for c in candidates:
            v = vals.get(c)
            if isinstance(v, str) and v:
                print(v)
                return 0
        return 1
    print('comando desconhecido')
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv))
