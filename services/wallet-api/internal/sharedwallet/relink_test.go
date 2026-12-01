package sharedwallet

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/store"
)

const relinkOrigin = "https://qd.example"

// recoverOnNewDevice gives u a recovery-phrase key and a new device of the
// same user (what /v1/auth/recover does), and returns the new principal.
func (e *env) recoverOnNewDevice(u *participant) (*participant, *ecdsa.PrivateKey) {
	e.t.Helper()
	recoveryKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		e.t.Fatal(err)
	}
	recoveryDER, _ := auth.SPKIDER(&recoveryKey.PublicKey)
	if err := e.st.Recovery().CreateMethod(ctx, &store.RecoveryMethod{ID: uuid.New(), UserID: u.p.UserID, Kind: store.RecoverySeed, PublicKey: recoveryDER, CreatedAt: e.clock}); err != nil {
		e.t.Fatal(err)
	}
	deviceKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		e.t.Fatal(err)
	}
	deviceDER, _ := auth.SPKIDER(&deviceKey.PublicKey)
	d := &store.Device{ID: uuid.New(), UserID: u.p.UserID, PublicKey: deviceDER, Platform: store.PlatformWeb, Label: u.name + " new", LastSeenAt: e.clock, CreatedAt: e.clock}
	if _, err := e.st.Recovery().RecoverDevice(ctx, d, false, e.clock); err != nil {
		e.t.Fatal(err)
	}
	return &participant{p: &auth.Principal{UserID: u.p.UserID, DeviceID: d.ID, SessionID: uuid.New()}, key: deviceKey, name: u.name}, recoveryKey
}

func (e *env) relink(u *participant, recoveryKey *ecdsa.PrivateKey) (*RelinkResult, error) {
	d, err := e.st.Devices().GetByID(ctx, u.p.DeviceID)
	if err != nil {
		e.t.Fatal(err)
	}
	issued := e.clock.Unix()
	return e.svc.RelinkSeats(ctx, u.p, relinkOrigin, issued, sign(e.t, recoveryKey, []byte(RelinkMessage(relinkOrigin, u.p.UserID, d.ID, d.PublicKey, issued))), "")
}

func TestRelinkMovesSeatsAndKeepsRecordedVotes(t *testing.T) {
	e := newEnv(t)
	wid, users := e.wallet(3)
	acct := e.account(wid, users[0], "Ops")
	prop := e.propose(wid, users[0], acct.ID)
	e.ok(e.vote(users[1], prop, store.VoteApprove)) // recorded with the OLD device

	moved, recoveryKey := e.recoverOnNewDevice(users[1])
	res, err := e.relink(moved, recoveryKey)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Members) != 1 || res.Members[0].WalletID != wid || res.Members[0].DeviceID != moved.p.DeviceID {
		t.Fatalf("relinked %+v", res.Members)
	}
	m := e.me(moved, wid)
	if m.DeviceID != moved.p.DeviceID {
		t.Fatal("seat still bound to the old device")
	}

	// The old device can no longer act for the seat; the vote it cast stays.
	if _, err := e.vote(users[1], e.propose(wid, users[0], acct.ID), store.VoteApprove); !errors.Is(err, ErrWrongDevice) {
		t.Fatalf("old device voted after re-link: %v", err)
	}
	pv, err := e.svc.GetProposal(ctx, users[0].p, prop.ID)
	if err != nil {
		t.Fatal(err)
	}
	if pv.Approvals != 1 {
		t.Fatalf("recorded vote lost: %d approvals", pv.Approvals)
	}
	// The new device votes for the seat.
	e.ok(e.vote(moved, e.propose(wid, users[0], acct.ID), store.VoteApprove))

	// Other members see that the seat moved.
	v, err := e.svc.GetWallet(ctx, users[0].p, wid)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := v.RelinkedAt[m.ID]; !ok {
		t.Fatal("other members cannot see the re-link")
	}
	if _, ok := v.RelinkedAt[e.me(users[0], wid).ID]; ok {
		t.Fatal("an unmoved member is reported as re-linked")
	}

	// Doing it again changes nothing.
	again, err := e.relink(moved, recoveryKey)
	if err != nil || len(again.Members) != 0 {
		t.Fatalf("second re-link: %v %+v", err, again)
	}
}

func TestRelinkNeedsThePhraseKey(t *testing.T) {
	e := newEnv(t)
	wid, users := e.wallet(2)
	moved, recoveryKey := e.recoverOnNewDevice(users[1])
	d, _ := e.st.Devices().GetByID(ctx, moved.p.DeviceID)
	issued := e.clock.Unix()
	msg := []byte(RelinkMessage(relinkOrigin, moved.p.UserID, d.ID, d.PublicKey, issued))

	// A device session alone (signing with the device key) cannot move seats.
	if _, err := e.svc.RelinkSeats(ctx, moved.p, relinkOrigin, issued, sign(t, moved.key, msg), ""); !errors.Is(err, ErrRelinkSignature) {
		t.Fatalf("device-key signature accepted: %v", err)
	}
	// A signature for another origin does not verify here.
	other := []byte(RelinkMessage("https://evil.example", moved.p.UserID, d.ID, d.PublicKey, issued))
	if _, err := e.svc.RelinkSeats(ctx, moved.p, relinkOrigin, issued, sign(t, recoveryKey, other), ""); !errors.Is(err, ErrRelinkSignature) {
		t.Fatalf("signature for another origin accepted: %v", err)
	}
	// Stale requests are refused.
	if _, err := e.svc.RelinkSeats(ctx, moved.p, relinkOrigin, issued-int64(RelinkClockSkew.Seconds())-60, sign(t, recoveryKey, msg), ""); !errors.Is(err, ErrRelinkClock) {
		t.Fatalf("stale re-link accepted: %v", err)
	}
	if m := e.me(users[1], wid); m.DeviceID == moved.p.DeviceID {
		t.Fatal("a refused re-link moved the seat")
	}
	// An account without a phrase key cannot re-link at all.
	if _, err := e.relink(users[0], recoveryKey); !errors.Is(err, ErrNoRecoveryKey) && !errors.Is(err, ErrRelinkSignature) {
		t.Fatalf("re-link without an enrolled phrase: %v", err)
	}
}

func TestRelinkEndsWorkTheNewDeviceCannotFinish(t *testing.T) {
	e := newEnv(t)

	// An open key generation the member takes part in is ended.
	wid, users := e.wallet(3)
	kg := e.startKeygen(users[0], wid)
	moved, recoveryKey := e.recoverOnNewDevice(users[2])
	if _, err := e.relink(moved, recoveryKey); err != nil {
		t.Fatal(err)
	}
	got, _, err := e.st.SharedWallets().GetKeyGeneration(ctx, kg.KG.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != store.KeygenFailed || got.FailureReason != KeygenFailParticipantRelinked {
		t.Fatalf("keygen %s %q, want failed %q", got.Status, got.FailureReason, KeygenFailParticipantRelinked)
	}

	// A signing session where the member is a signer is ended.
	_, _, prop, signers := e.approvedProposal(3)
	if _, err := e.svc.StartSigning(ctx, signers[0].p, prop.ID); err != nil {
		t.Fatal(err)
	}
	signer, rk := e.recoverOnNewDevice(signers[1])
	if _, err := e.relink(signer, rk); err != nil {
		t.Fatal(err)
	}
	ss, _, err := e.st.SharedWallets().LatestSigningSession(ctx, prop.ID, e.clock)
	if err != nil {
		t.Fatal(err)
	}
	if ss.Status != store.SigningFailed || ss.FailureReason != store.SigningFailParticipantAbort {
		t.Fatalf("signing session %s %q, want failed", ss.Status, ss.FailureReason)
	}
}
