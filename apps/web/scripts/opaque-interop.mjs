// OPAQUE interoperability client (ADR 0025, step 0).
// Runs the browser library (@serenity-kit/opaque) as the client against the Go
// server (bytemare/opaque), which drives this script over stdin/stdout with one
// JSON object per line. Started by services/wallet-api/internal/recovery's
// interop test; not part of the app bundle.
import * as opaque from '@serenity-kit/opaque';
import { createInterface } from 'node:readline';

await opaque.ready;
const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const recv = async () => JSON.parse((await lines.next()).value);

const { username, server, password, wrongPassword, keyStretching } = await recv();
const identifiers = { client: username, server };

// Registration.
const reg = opaque.client.startRegistration({ password });
send({ registrationRequest: reg.registrationRequest });
const { registrationResponse } = await recv();
const fin = opaque.client.finishRegistration({
  password, registrationResponse, clientRegistrationState: reg.clientRegistrationState, identifiers, keyStretching,
});
send({ registrationRecord: fin.registrationRecord, exportKey: fin.exportKey, serverStaticPublicKey: fin.serverStaticPublicKey });

// Logins: the right password, then a wrong one, then a mismatched server identity.
for (const [pw, ids] of [[password, identifiers], [wrongPassword, identifiers], [password, { client: username, server: 'evil.example' }]]) {
  const start = opaque.client.startLogin({ password: pw });
  send({ startLoginRequest: start.startLoginRequest });
  const { loginResponse } = await recv();
  const done = opaque.client.finishLogin({
    clientLoginState: start.clientLoginState, loginResponse, password: pw, identifiers: ids, keyStretching,
  });
  send(done ? { finishLoginRequest: done.finishLoginRequest, sessionKey: done.sessionKey, exportKey: done.exportKey } : { failed: true });
}
rl.close();
