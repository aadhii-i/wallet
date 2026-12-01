package nativecustody

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"testing"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
)

// ADR 0025: a relay message stored before a seat re-link was signed with the
// member's previous device key, and must still verify from the key history.
func TestRoomMessageVerifiesWithPreviousDeviceKey(t *testing.T) {
	keyOf := func() (*ecdsa.PrivateKey, []byte) {
		k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		der, err := x509.MarshalPKIXPublicKey(&k.PublicKey)
		if err != nil {
			t.Fatal(err)
		}
		return k, der
	}
	oldKey, oldDER := keyOf()
	_, newDER := keyOf()
	kg := uuid.New()
	w := &store.SharedWallet{ID: uuid.New(), KeyGenerationID: &kg, MembershipVersion: 3}
	account := uuid.NewString()
	msg := roomMessage{ID: "m1", From: "p1", Kind: "enrollment", Session: "s1", Payload: "cGF5bG9hZA"}
	payload := sha256.Sum256([]byte(msg.Payload))
	body, _ := json.Marshal([]any{"QDWallet-BitcoinRelay/v1", w.ID.String(), account, kg.String(), w.MembershipVersion, msg.Kind, msg.Session, hex.EncodeToString(payload[:])})
	digest := sha256.Sum256(body)
	r, s, err := ecdsa.Sign(rand.Reader, oldKey, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	sig := append(r.FillBytes(make([]byte, 32)), s.FillBytes(make([]byte, 32))...)
	msg.Signature = base64.RawURLEncoding.EncodeToString(sig)

	member := &store.SharedMember{DevicePublicKey: newDER} // re-linked: the current key is new
	if verifyRoomMessage("bitcoin", w, account, member, nil, msg) {
		t.Fatal("verified against a key that never signed it")
	}
	if !verifyRoomMessage("bitcoin", w, account, member, [][]byte{oldDER}, msg) {
		t.Fatal("message signed with the previous device key was rejected")
	}
	if verifyRoomMessage("hedera", w, account, member, [][]byte{oldDER}, msg) {
		t.Fatal("verified under another chain's domain")
	}
}
