package storetest

import (
	"bytes"
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
)

// Dkg exercises the distributed key generation messages (ADR 0027).
func Dkg(t *testing.T, st store.Store) {
	ctx := context.Background()
	sw := st.SharedWallets()
	u := newUser(t, st)
	d := newDevice(t, st, u)
	now := time.Now().UTC().Truncate(time.Microsecond)
	w := &store.SharedWallet{ID: uuid.New(), Name: "w", CreatedBy: u, PolicyVersion: 1, PolicyNumerator: 1, PolicyDenominator: 1,
		PolicyRounding: "ceil", MembershipVersion: 1, KeyStatus: store.KeyNone, CreatedAt: now}
	owner := &store.SharedMember{ID: uuid.New(), WalletID: w.ID, UserID: u, DeviceID: d.ID, DevicePublicKey: d.PublicKey,
		Role: store.RoleOwner, Status: store.MemberActive, JoinedAt: now}
	must(t, sw.CreateWallet(ctx, w, owner))

	// A dealer ceremony refuses DKG messages and defaults to mode dealer.
	dealer := &store.KeyGeneration{ID: uuid.New(), WalletID: w.ID, MembershipVersion: 1, Threshold: 1, Parties: 1, DealerMemberID: owner.ID,
		Status: store.KeygenCollectingKeys, CreatedAt: now, ExpiresAt: now.Add(time.Hour)}
	must(t, sw.CreateKeyGeneration(ctx, dealer, []*store.KeygenParticipant{{KeygenID: dealer.ID, MemberID: owner.ID, PartyIndex: 1}}))
	got, _, err := sw.GetKeyGeneration(ctx, dealer.ID)
	must(t, err)
	if got.Mode != store.KeygenModeDealer {
		t.Fatalf("default mode %q", got.Mode)
	}
	_, err = sw.RegisterEncryptionKey(ctx, dealer.ID, owner.ID, bytes.Repeat([]byte{1}, 1216), bytes.Repeat([]byte{2}, 64), now)
	must(t, err)
	wantErr(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: dealer.ID, Kind: store.DkgCommitR, From: 1, Payload: []byte("c")}, now), store.ErrKeygenClosed)
	_, err = sw.FailKeyGeneration(ctx, dealer.ID, store.KeygenFailCancelled, now)
	must(t, err)

	kg := &store.KeyGeneration{ID: uuid.New(), WalletID: w.ID, MembershipVersion: 1, Threshold: 1, Parties: 1, DealerMemberID: owner.ID,
		Mode: store.KeygenModeDKG, Status: store.KeygenCollectingKeys, CreatedAt: now, ExpiresAt: now.Add(time.Hour)}
	must(t, sw.CreateKeyGeneration(ctx, kg, []*store.KeygenParticipant{{KeygenID: kg.ID, MemberID: owner.ID, PartyIndex: 1}}))
	// Not yet in dealing: messages are refused.
	wantErr(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgCommitR, From: 1, Payload: []byte("c")}, now), store.ErrKeygenClosed)
	_, err = sw.RegisterEncryptionKey(ctx, kg.ID, owner.ID, bytes.Repeat([]byte{1}, 1216), bytes.Repeat([]byte{2}, 64), now)
	must(t, err)

	must(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgCommitR, From: 1, Payload: []byte("c1")}, now))
	wantErr(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgCommitR, From: 1, Payload: []byte("c2")}, now), store.ErrConflict)
	must(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgEnvelope, From: 1, To: 1, Payload: []byte("env")}, now))
	must(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgTrial1, From: 1, SetIndex: 2, Payload: []byte("b")}, now))
	must(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgTrial1, From: 1, SetIndex: 1, Payload: []byte("a")}, now))
	ms, err := sw.ListDkgMessages(ctx, kg.ID, store.DkgCommitR, -1)
	must(t, err)
	if len(ms) != 1 || string(ms[0].Payload) != "c1" || ms[0].CreatedAt.IsZero() {
		t.Fatalf("commitments %+v", ms)
	}
	tr, err := sw.ListDkgMessages(ctx, kg.ID, store.DkgTrial1, -1)
	must(t, err)
	if len(tr) != 2 || tr[0].SetIndex != 1 || tr[1].SetIndex != 2 {
		t.Fatalf("trial order %+v", tr)
	}
	// A restarted set: the same party's message for a later attempt is a new
	// message; the same attempt twice still conflicts. A restart has no payload.
	must(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgTrialRestart, From: 1, SetIndex: 1}, now))
	must(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgTrial1, From: 1, SetIndex: 1, Attempt: 1, Payload: []byte("a2")}, now))
	wantErr(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgTrial1, From: 1, SetIndex: 1, Attempt: 1, Payload: []byte("a3")}, now), store.ErrConflict)
	tr, err = sw.ListDkgMessages(ctx, kg.ID, store.DkgTrial1, -1)
	must(t, err)
	if len(tr) != 3 || tr[0].Attempt != 0 || tr[1].Attempt != 1 || string(tr[1].Payload) != "a2" || tr[2].SetIndex != 2 {
		t.Fatalf("trial attempts %+v", tr)
	}
	rs, err := sw.ListDkgMessages(ctx, kg.ID, store.DkgTrialRestart, -1)
	must(t, err)
	if len(rs) != 1 || rs[0].Attempt != 0 || len(rs[0].Payload) != 0 {
		t.Fatalf("trial restarts %+v", rs)
	}
	if es, _ := sw.ListDkgMessages(ctx, kg.ID, store.DkgEnvelope, 2); len(es) != 0 {
		t.Fatal("envelope listed for another recipient")
	}

	_, err = sw.CompleteDkg(ctx, kg.ID, bytes.Repeat([]byte{7}, 32), map[uuid.UUID][]byte{}, now)
	wantErr(t, err, store.ErrKeygenIncomplete)
	done, err := sw.CompleteDkg(ctx, kg.ID, bytes.Repeat([]byte{7}, 32), map[uuid.UUID][]byte{owner.ID: bytes.Repeat([]byte{9}, 32)}, now)
	must(t, err)
	if done.Status != store.KeygenAwaitingProvisioning || !bytes.Equal(done.Fingerprint, bytes.Repeat([]byte{7}, 32)) {
		t.Fatalf("after complete %+v", done)
	}
	_, parts, err := sw.GetKeyGeneration(ctx, kg.ID)
	must(t, err)
	if !bytes.Equal(parts[0].EnvelopeHash, bytes.Repeat([]byte{9}, 32)) {
		t.Fatal("envelope hash not set")
	}
	if es, _ := sw.ListDkgMessages(ctx, kg.ID, store.DkgEnvelope, -1); len(es) != 0 {
		t.Fatal("DKG envelopes not deleted at completion")
	}
	// The usual acknowledgement activates the key.
	fin, err := sw.AckProvisioning(ctx, kg.ID, owner.ID, bytes.Repeat([]byte{7}, 32), []byte("sig"), now)
	must(t, err)
	if fin.Status != store.KeygenComplete {
		t.Fatalf("status %s", fin.Status)
	}
	wantErr(t, sw.PutDkgMessage(ctx, &store.DkgMessage{KeygenID: kg.ID, Kind: store.DkgCommitR, From: 1, To: 0, SetIndex: 9, Payload: []byte("x")}, now), store.ErrKeygenClosed)

	// Replacing the active key: only a ceremony naming that key may start.
	other := uuid.New()
	bad := &store.KeyGeneration{ID: uuid.New(), WalletID: w.ID, MembershipVersion: 1, Threshold: 1, Parties: 1, DealerMemberID: owner.ID,
		Mode: store.KeygenModeDKG, ReplacesKeygenID: &other, Status: store.KeygenCollectingKeys, CreatedAt: now, ExpiresAt: now.Add(time.Hour)}
	wantErr(t, sw.CreateKeyGeneration(ctx, bad, []*store.KeygenParticipant{{KeygenID: bad.ID, MemberID: owner.ID, PartyIndex: 1}}), store.ErrConflict)
	replaces := kg.ID
	up := &store.KeyGeneration{ID: uuid.New(), WalletID: w.ID, MembershipVersion: 1, Threshold: 1, Parties: 1, DealerMemberID: owner.ID,
		Mode: store.KeygenModeDKG, ReplacesKeygenID: &replaces, Status: store.KeygenCollectingKeys, CreatedAt: now, ExpiresAt: now.Add(time.Hour)}
	must(t, sw.CreateKeyGeneration(ctx, up, []*store.KeygenParticipant{{KeygenID: up.ID, MemberID: owner.ID, PartyIndex: 1}}))
	got, _, err = sw.GetKeyGeneration(ctx, up.ID)
	must(t, err)
	if got.ReplacesKeygenID == nil || *got.ReplacesKeygenID != kg.ID {
		t.Fatalf("replaces %v", got.ReplacesKeygenID)
	}
	cur, err := sw.GetWallet(ctx, w.ID)
	must(t, err)
	if cur.KeyStatus != store.KeyActive || *cur.KeyGenerationID != kg.ID {
		t.Fatal("the old key must stay active during the upgrade")
	}
	_, err = sw.RegisterEncryptionKey(ctx, up.ID, owner.ID, bytes.Repeat([]byte{1}, 1216), bytes.Repeat([]byte{2}, 64), now)
	must(t, err)
	fp2 := bytes.Repeat([]byte{8}, 32)
	_, err = sw.CompleteDkg(ctx, up.ID, fp2, map[uuid.UUID][]byte{owner.ID: bytes.Repeat([]byte{9}, 32)}, now)
	must(t, err)
	_, err = sw.AckProvisioning(ctx, up.ID, owner.ID, fp2, []byte("sig"), now)
	must(t, err)
	cur, err = sw.GetWallet(ctx, w.ID)
	must(t, err)
	if cur.KeyStatus != store.KeyActive || *cur.KeyGenerationID != up.ID || !bytes.Equal(cur.KeyFingerprint, fp2) {
		t.Fatalf("after upgrade %+v", cur)
	}
}
