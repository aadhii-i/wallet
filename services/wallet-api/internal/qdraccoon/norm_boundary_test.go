package qdraccoon

import (
	"encoding/json"
	"math/big"
	"os"
	"testing"
)

// The same public boundary vectors are exercised by qd-crypto. They are not
// signatures and do not demonstrate a forged challenge or an unauthorized spend.
func TestSharedSignatureNormBoundaries(t *testing.T) {
	var fixture struct {
		Bound string `json:"normBoundSq"`
		Cases []struct {
			Name   string   `json:"name"`
			Delta  int64    `json:"delta"`
			Accept bool     `json:"accept"`
			Z      []uint64 `json:"z"`
		} `json:"cases"`
	}
	raw, err := os.ReadFile("testdata/signature_norm_boundaries.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if fixture.Bound != normBoundSq.String() {
		t.Fatal("shared threshold differs from backend")
	}
	for _, tc := range fixture.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			sig := &Signature{Z: make(PolyVec, L), H: make(PolyVec, K)}
			copy(sig.Z[0][:], tc.Z)
			exact := new(big.Int)
			for _, c := range tc.Z {
				x := new(big.Int).SetUint64(c)
				exact.Add(exact, new(big.Int).Mul(x, x))
			}
			want := new(big.Int).Add(normBoundSq, big.NewInt(tc.Delta))
			if exact.Cmp(want) != 0 {
				t.Fatal("fixture is not the stated distance from the bound")
			}
			if sqNormWithinBound(sig) != tc.Accept {
				t.Fatal("unexpected boundary decision")
			}
			for i, c := range tc.Z {
				sig.Z[0][i] = Q - c
			}
			if sqNormWithinBound(sig) != tc.Accept {
				t.Fatal("negative residues changed the boundary decision")
			}
			if tc.Delta == -1 {
				for _, h := range []uint64{1, QW / 2, QW - 1} {
					sig.H[0][0] = h
					if sqNormWithinBound(sig) {
						t.Fatal("lifted hint was not included in the norm")
					}
				}
			}
		})
	}
}
