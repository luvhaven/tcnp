# Document scanner

Checks documents sent in TCNP chats for viruses, using ClamAV. It runs as its
own small service because ClamAV cannot run inside a Vercel function.

**It needs 3 GB of memory at the least; 4 GB is better.** With less, ClamAV is
stopped by the host, usually while it loads new signatures.

## Put it online

Any host that runs a Dockerfile will do (Railway, Render, Fly.io, a VPS).

1. Make a token: `openssl rand -hex 32`
2. Create a service from this repository with the root folder set to `scanner`.
3. Set `SCANNER_TOKEN` to the token. The host provides `PORT`.
4. Give it a public HTTPS address, and set its health check to `/health`.
   The first start takes a few minutes: it downloads the signatures.
5. Wait until `https://<address>/health` answers `{"ready":true}`.

Run one copy, always on. Do not let it sleep when idle.

## Connect the app

In Vercel, Settings, Environment Variables:

| Name | Value |
|---|---|
| `DOCUMENT_SCAN_URL` | `https://<address>/scan` |
| `DOCUMENT_SCAN_TOKEN` | the same token |
| `DOCUMENT_SCAN_MODE` | `required` |

Then redeploy. From then on a document must be found clean before it can be
sent. If the scanner cannot be reached, documents are refused with "The virus
check isn't available right now"; ordinary messages are not affected.

## Check that it works

EICAR is a harmless file every scanner reports as a virus. Download
`eicar.com.txt` from eicar.org, then:

    curl -X POST -H "Authorization: Bearer $TOKEN" --data-binary @eicar.com.txt https://<address>/scan

It must answer `{"status":"infected"}`.
