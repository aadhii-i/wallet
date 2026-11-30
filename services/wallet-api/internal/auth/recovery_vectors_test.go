package auth_test

import (
	"crypto/ecdh"
	"crypto/elliptic"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"io"
	"math/big"
	"testing"

	"golang.org/x/crypto/hkdf"

	"github.com/qdwallet/wallet-api/internal/auth"
)

// Cross-implementation check of the ADR 0025 recovery key: re-derive it in Go
// from the BIP-39 test seed and compare with the TypeScript vectors in
// packages/wallet-core/test/account-recovery.test.ts.
const (
	// BIP-39 seed of "abandon ×11 about" with an empty passphrase (standard vector).
	vectorSeed    = "5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4"
	vectorSecret  = "54ca16a673a79f505f974b9b81098f0da1c9f62c3b8616a5cf9a61402a90bd51"
	vectorSPKI    = "3059301306072a8648ce3d020106082a8648ce3d030107034200046a10a73255d03055d24516ead4c1f499a0390e9a88146af801f8cc2001e75e7f4ae6cf5ee35e459662f5f7ae47b0a1f1e2973904ffecc454feb502f3e213a2b1"
	vectorMessage = "QDWallet-Recover|v1|test-vector"
	vectorSig     = "68aa422c2939d98f146995e03cf6e05fd18bae05444566dc0f6cabad53819f7113672fab47bf578c449b937ae9a1668d05b85fddf458fa1877526207cbe07091"
)

func TestRecoveryKeyVectorsMatchTheClient(t *testing.T) {
	seed, _ := hex.DecodeString(vectorSeed)
	okm := make([]byte, 48)
	if _, err := io.ReadFull(hkdf.New(sha256.New, seed, []byte("QDWallet"), []byte("QDWallet-AccountRecovery|v1|p256")), okm); err != nil {
		t.Fatal(err)
	}
	n := elliptic.P256().Params().N
	d := new(big.Int).Mod(new(big.Int).SetBytes(okm), new(big.Int).Sub(n, big.NewInt(1)))
	d.Add(d, big.NewInt(1))
	secret := d.FillBytes(make([]byte, 32))
	if hex.EncodeToString(secret) != vectorSecret {
		t.Fatalf("secret %x, want %s", secret, vectorSecret)
	}
	priv, err := ecdh.P256().NewPrivateKey(secret)
	if err != nil {
		t.Fatal(err)
	}
	spki, err := x509.MarshalPKIXPublicKey(priv.PublicKey())
	if err != nil {
		t.Fatal(err)
	}
	if hex.EncodeToString(spki) != vectorSPKI {
		t.Fatalf("spki %x, want %s", spki, vectorSPKI)
	}
	pub, err := auth.ParseSPKIPublicKeyB64URL(base64.RawURLEncoding.EncodeToString(spki))
	if err != nil {
		t.Fatal(err)
	}
	sig, _ := hex.DecodeString(vectorSig)
	if err := auth.VerifyP1363Signature(pub, []byte(vectorMessage), sig); err != nil {
		t.Fatalf("server rejects the client's signature: %v", err)
	}
	if auth.VerifyP1363Signature(pub, []byte(vectorMessage+"x"), sig) == nil {
		t.Fatal("signature verified for another message")
	}
}
