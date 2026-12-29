package sharedwallet

import (
	"bytes"
	"encoding/hex"
	"reflect"
	"testing"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
)

// Shared with packages/rpc/test/shared-dkg.test.ts (ADR 0027).
func TestDkgVectors(t *testing.T) {
	kgID := uuid.MustParse("01900000-0000-7000-8000-0000000000a1")
	check := func(name, got, want string) {
		t.Helper()
		if got != want {
			t.Fatalf("%s: got %s want %s", name, got, want)
		}
	}
	check("commitR", hex.EncodeToString(DkgCommitR(3, bytes.Repeat([]byte{1}, 32))), "7e8166a06b44241b1120af716ee606b80c697c9ba07032265493a0203a2fa6a2")
	check("commitT", hex.EncodeToString(DkgCommitT(2, make([]byte, dkgTBytes))), "7b8879654017290a2776b781ab16f3e040e11a33fbfed2da14fd229846857d39")
	check("trialSid", hex.EncodeToString(DkgTrialSID(kgID, 1, 0)), "a2500d2978b188e4594c46f01bfe016d7656654643ba4d9802f7773a0dca7677")
	check("trialSidAttempt", hex.EncodeToString(DkgTrialSID(kgID, 1, 2)), "42e322d36ce92d091b506acc7a5877a4939377f9585d8cbb3a9766d04adbf284")
	check("trialMsg", hex.EncodeToString(DkgTrialMessage(kgID, hex.EncodeToString(bytes.Repeat([]byte{0xab}, 32)))), "85b13479d7d396b03b1b18107bf27dfcff1af6ba3db833efd4496cad444f863d")
	check("incoming", hex.EncodeToString(DkgIncomingDigest([]*store.DkgMessage{
		{From: 2, Payload: bytes.Repeat([]byte{2}, 10)}, {From: 1, Payload: bytes.Repeat([]byte{1}, 10)},
	})), "f8d2af26c1f00c505ad3ff93030c4f189c2219ccce80577faaa236fc424d411d")
	kg := &store.KeyGeneration{ID: kgID, WalletID: uuid.MustParse("01900000-0000-7000-8000-000000000002"), Threshold: 2, Parties: 3, MembershipVersion: 5}
	part := &store.KeygenParticipant{MemberID: uuid.MustParse("01900000-0000-7000-8000-000000000004"), PartyIndex: 1}
	check("combined", string(DkgCombinedMessage(kg, part, bytes.Repeat([]byte{0xab}, 32), bytes.Repeat([]byte{7}, 4), bytes.Repeat([]byte{0xcd}, 32))),
		"QDWallet-DkgCombined|v1|01900000-0000-7000-8000-000000000002|01900000-0000-7000-8000-0000000000a1|01900000-0000-7000-8000-000000000004|1|2|3|5|"+
			hex.EncodeToString(bytes.Repeat([]byte{0xab}, 32))+"|b451d8a7cc6defde9cb05a0bdc0b13e9c01860479d86fce7db4d093e0793b349|"+hex.EncodeToString(bytes.Repeat([]byte{0xcd}, 32)))
	for _, c := range []struct {
		t, n int
		want [][]int
	}{{2, 3, [][]int{{1, 2}, {1, 3}}}, {3, 5, [][]int{{1, 2, 3}, {1, 4, 5}}}, {4, 8, [][]int{{1, 2, 3, 4}, {5, 6, 7, 8}}}} {
		if got := CoveringActiveSets(c.t, c.n); !reflect.DeepEqual(got, c.want) {
			t.Fatalf("covering sets %d-of-%d: %v", c.t, c.n, got)
		}
	}
}

func TestDkgDisabledAndModes(t *testing.T) {
	e := newEnv(t)
	wid, users := e.wallet(1)
	owner := users[0]
	if _, err := e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG); err != ErrDkgDisabled {
		t.Fatalf("dkg while disabled: %v", err)
	}
	if _, err := e.svc.StartKeyGenerationMode(ctx, owner.p, wid, "other"); err == nil {
		t.Fatal("unknown mode accepted")
	}
	e.svc.WithDKG(true)
	v, err := e.svc.StartKeyGenerationMode(ctx, owner.p, wid, store.KeygenModeDKG)
	if err != nil {
		t.Fatal(err)
	}
	if v.KG.Mode != store.KeygenModeDKG || v.Dkg == nil || v.Dkg.Phase != "keys" {
		t.Fatalf("view %+v %+v", v.KG, v.Dkg)
	}
	if err := e.registerKey(owner, wid, v); err != nil {
		t.Fatal(err)
	}
	// The owner cannot deal; a reveal before every commitment is out of order.
	if _, err := e.deal(owner, wid, v.KG.ID, bytes.Repeat([]byte{1}, 32)); err != ErrDkgWrongMode {
		t.Fatalf("deal in dkg mode: %v", err)
	}
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgRevealR, Payload: make([]byte, 32)}); err != ErrDkgOutOfOrder {
		t.Fatalf("early reveal: %v", err)
	}
	r := bytes.Repeat([]byte{5}, 32)
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgCommitR, Payload: DkgCommitR(1, r)}); err != nil {
		t.Fatal(err)
	}
	// Retry with the same content is accepted; different content is not.
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgCommitR, Payload: DkgCommitR(1, r)}); err != nil {
		t.Fatalf("idempotent retry: %v", err)
	}
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgCommitR, Payload: make([]byte, 32)}); err != ErrDkgDuplicate {
		t.Fatalf("changed commitment: %v", err)
	}
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgRevealR, Payload: make([]byte, 32)}); err != ErrDkgCommitment {
		t.Fatalf("wrong reveal: %v", err)
	}
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgRevealR, Payload: r}); err != nil {
		t.Fatal(err)
	}
	// commit_t needs this party's envelopes first.
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgCommitT, Payload: make([]byte, 32)}); err != ErrKeygenIncomplete {
		t.Fatalf("commit_t before envelopes: %v", err)
	}
	if _, err := e.svc.SubmitDkg(ctx, owner.p, wid, v.KG.ID, DkgSubmission{Kind: store.DkgEnvelope, To: 2, Payload: make([]byte, dkgEnvelopeBytes)}); err == nil {
		t.Fatal("envelope to a party outside the ceremony accepted")
	}
}
