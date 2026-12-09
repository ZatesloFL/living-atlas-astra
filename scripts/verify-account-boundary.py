"""Opt-in rejection probes only. Never signs in a real person or saves a world."""
import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import urllib.error
import urllib.request

if os.environ.get('ATLAS_ACCOUNT_LIVE_TEST') != '1':
    raise SystemExit('Set ATLAS_ACCOUNT_LIVE_TEST=1 for synthetic rejection probes against the deployed Atlas account function.')

endpoint = 'https://ftnxmuenqfqkodizyekk.supabase.co/functions/v1/atlas-account'
origin = 'https://zateslofl.github.io'
keys_url = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
with urllib.request.urlopen(keys_url, timeout=15) as response:
    public_keys = json.load(response)
key_id = public_keys['keys'][0]['kid']
# A fresh local key deliberately cannot produce a valid Google signature.
# Capture its forged token in memory only: neither bearer nor key is printed.
code = """
import {generateKeyPair,SignJWT} from 'jose';
import {FIREBASE_PROJECT_ID} from './supabase/functions/atlas-account/identity-config.js';
import {ACCOUNT_OWNER} from './supabase/functions/atlas-account/protocol.js';
const pair=await generateKeyPair('RS256'),now=Math.floor(Date.now()/1000);
const token=await new SignJWT({iss:'https://securetoken.google.com/'+FIREBASE_PROJECT_ID,aud:FIREBASE_PROJECT_ID,sub:ACCOUNT_OWNER,user_id:ACCOUNT_OWNER,iat:now,exp:now+300,auth_time:now,name:'Synthetic rejection probe'})
.setProtectedHeader({alg:'RS256',kid:process.argv[1]}).sign(pair.privateKey);
process.stdout.write(token);
"""
fake_signature = subprocess.run(['node', '--input-type=module', '-e', code, key_id],
    cwd=Path(__file__).resolve().parents[1], capture_output=True, text=True, check=True).stdout

results = []
def probe(label, path, method, credential=None, body=None, request_origin=origin, expected=401, code=None):
    headers = {'Origin': request_origin, 'Content-Type': 'application/json'}
    if credential:
        headers['Authorization'] = 'Bearer ' + credential
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(endpoint+path, data=data, headers=headers, method=method)
    try:
        response = urllib.request.urlopen(request, timeout=20)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        raw = response.read()
        payload = json.loads(raw) if raw else {}
        result = {'case': label, 'at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                  'status': response.status, 'failureClass': payload.get('code'),
                  'cors': response.headers.get('Access-Control-Allow-Origin'), 'receiptId': None}
    assert result['status'] == expected, result
    if code:
        assert result['failureClass'] == code, result
    assert result['cors'] == (origin if request_origin == origin else None), result
    results.append(result)

probe('preflight', '/world', 'OPTIONS', expected=204)
probe('missing account credential', '/world', 'GET', code='SESSION_CLOSED')
probe('anonymous browser holder is not an account session', '/world', 'GET', 'a'*64, code='SESSION_CLOSED')
probe('anonymous holder cannot revoke a link', '/revoke', 'POST', 'a'*64, {}, code='SESSION_CLOSED')
probe('unsigned synthetic token', '/sign-in', 'POST', 'synthetic.invalid.signature', {}, code='IDENTITY_INVALID')
probe('real Google key id with forged signature', '/sign-in', 'POST', fake_signature, {}, code='IDENTITY_INVALID')
probe('client-claimed identity in body', '/sign-in', 'POST', fake_signature, {'accountId': 'synthetic-claimed'}, expected=400, code='INVALID_REQUEST')
probe('unrelated web origin', '/world', 'GET', 'a'*64, request_origin='https://unrelated.invalid', expected=403, code='ORIGIN_REFUSED')

evidence = {'kind': 'real deployed endpoint rejection captures; all presented credentials synthetic and invalid',
            'endpoint': endpoint, 'realOwnerSignIn': False, 'positiveRevocationProof': False, 'calls': results}
if len(sys.argv) > 1:
    Path(sys.argv[1]).write_text(json.dumps(evidence, indent=2)+'\n')
print(json.dumps(evidence, indent=2))
