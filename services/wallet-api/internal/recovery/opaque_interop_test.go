package recovery

// OPAQUE interoperability gate (ADR 0025, step 0): the Go server
// (bytemare/opaque) against the browser client library (@serenity-kit/opaque,
// opaque-ke compiled to WebAssembly), driven through
// apps/web/scripts/opaque-interop.mjs. Needs Node and the web app's
// node_modules, so it only runs with OPAQUE_INTEROP=1.

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/bytemare/opaque"
)

func decodeB64(t *testing.T, s string) []byte {
	t.Helper()
	for _, enc := range []*base64.Encoding{base64.RawURLEncoding, base64.URLEncoding, base64.StdEncoding, base64.RawStdEncoding} {
		if b, err := enc.DecodeString(s); err == nil {
			return b
		}
	}
	t.Fatalf("not base64: %q", s)
	return nil
}

func TestOpaqueInteropWithBrowserClient(t *testing.T) {
	if os.Getenv("OPAQUE_INTEROP") != "1" {
		t.Skip("set OPAQUE_INTEROP=1 (needs node and apps/web node_modules)")
	}
	_, file, _, _ := runtime.Caller(0)
	webDir := filepath.Join(filepath.Dir(file), "..", "..", "..", "..", "apps", "web")

	const username, serverID = "alice_wallet", "qd-wallet-beta.onrender.com"
	conf := opaque.DefaultConfiguration() // ristretto255-SHA512, 3DH, SHA-512; empty context
	server, err := conf.Server()
	if err != nil {
		t.Fatal(err)
	}
	sk, pk := conf.KeyGen()
	if err := server.SetKeyMaterial(&opaque.ServerKeyMaterial{
		PrivateKey: sk, PublicKeyBytes: pk.Encode(), OPRFGlobalSeed: conf.GenerateOPRFSeed(), Identity: []byte(serverID),
	}); err != nil {
		t.Fatal(err)
	}
	des, err := conf.Deserializer()
	if err != nil {
		t.Fatal(err)
	}
	credentialID := []byte("user-0001") // the server-side user id, never the username

	cmd := exec.Command("node", "scripts/opaque-interop.mjs")
	cmd.Dir = webDir
	cmd.Stderr = os.Stderr
	stdin, _ := cmd.StdinPipe()
	stdout, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Wait() }()
	in := bufio.NewScanner(stdout)
	in.Buffer(make([]byte, 1<<20), 1<<20)
	send := func(v any) {
		b, _ := json.Marshal(v)
		_, _ = stdin.Write(append(b, '\n'))
	}
	recv := func() map[string]any {
		if !in.Scan() {
			t.Fatalf("client closed: %v", in.Err())
		}
		var m map[string]any
		if err := json.Unmarshal(in.Bytes(), &m); err != nil {
			t.Fatal(err)
		}
		return m
	}

	send(map[string]any{"username": username, "server": serverID, "password": "correct horse battery 9!", "wrongPassword": "correct horse battery 8!", "keyStretching": "memory-constrained"})

	// Registration.
	req, err := des.RegistrationRequest(decodeB64(t, recv()["registrationRequest"].(string)))
	if err != nil {
		t.Fatalf("registration request: %v", err)
	}
	resp, err := server.RegistrationResponse(req, credentialID, nil)
	if err != nil {
		t.Fatal(err)
	}
	send(map[string]string{"registrationResponse": base64.RawURLEncoding.EncodeToString(resp.Serialize())})
	fin := recv()
	regRecord, err := des.RegistrationRecord(decodeB64(t, fin["registrationRecord"].(string)))
	if err != nil {
		t.Fatalf("registration record: %v", err)
	}
	if !bytes.Equal(decodeB64(t, fin["serverStaticPublicKey"].(string)), pk.Encode()) {
		t.Fatal("client saw a different server public key")
	}
	regExportKey := decodeB64(t, fin["exportKey"].(string))
	record := &opaque.ClientRecord{RegistrationRecord: regRecord, CredentialIdentifier: credentialID, ClientIdentity: []byte(username)}

	login := func() (verified bool, client map[string]any, sessionSecret []byte) {
		ke1, err := des.KE1(decodeB64(t, recv()["startLoginRequest"].(string)))
		if err != nil {
			t.Fatalf("KE1: %v", err)
		}
		ke2, out, err := server.GenerateKE2(ke1, record)
		if err != nil {
			t.Fatalf("KE2: %v", err)
		}
		send(map[string]string{"loginResponse": base64.RawURLEncoding.EncodeToString(ke2.Serialize())})
		client = recv()
		if client["failed"] == true {
			return false, client, nil
		}
		ke3, err := des.KE3(decodeB64(t, client["finishLoginRequest"].(string)))
		if err != nil {
			t.Fatalf("KE3: %v", err)
		}
		return server.LoginFinish(ke3, out.ClientMAC) == nil, client, out.SessionSecret
	}

	ok, client, secret := login()
	if !ok {
		t.Fatal("correct password: server rejected KE3")
	}
	if !bytes.Equal(decodeB64(t, client["sessionKey"].(string)), secret) {
		t.Fatal("session keys differ")
	}
	if !bytes.Equal(decodeB64(t, client["exportKey"].(string)), regExportKey) {
		t.Fatal("login export key differs from registration export key")
	}
	if ok, _, _ := login(); ok {
		t.Fatal("wrong password was accepted")
	}
	if ok, _, _ := login(); ok {
		t.Fatal("mismatched server identity was accepted")
	}
}
