// Package storetest holds behaviour tests that every store.Store
// implementation must pass, so the memory and Postgres stores stay in parity.
package storetest

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
)

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func wantErr(t *testing.T, got, want error) {
	t.Helper()
	if !errors.Is(got, want) {
		t.Fatalf("got error %v, want %v", got, want)
	}
}

func newUser(t *testing.T, st store.Store) uuid.UUID {
	t.Helper()
	id := uuid.New()
	must(t, st.Users().Create(context.Background(), &store.User{ID: id, Status: store.UserActive, CreatedAt: time.Now().UTC()}))
	return id
}

func newDevice(t *testing.T, st store.Store, user uuid.UUID) *store.Device {
	t.Helper()
	now := time.Now().UTC().Truncate(time.Microsecond)
	d := &store.Device{ID: uuid.New(), UserID: user, PublicKey: []byte("dev-" + uuid.NewString()), Platform: store.PlatformWeb, LastSeenAt: now, CreatedAt: now}
	must(t, st.Devices().Create(context.Background(), d))
	return d
}

func newSession(t *testing.T, st store.Store, d *store.Device) uuid.UUID {
	t.Helper()
	now := time.Now().UTC()
	id := uuid.New()
	must(t, st.Sessions().Create(context.Background(), &store.Session{ID: id, DeviceID: d.ID, UserID: d.UserID, ExpiresAt: now.Add(time.Hour), CreatedAt: now}))
	return id
}

func newSeed(user uuid.UUID, key string) *store.RecoveryMethod {
	now := time.Now().UTC().Truncate(time.Microsecond)
	return &store.RecoveryMethod{ID: uuid.New(), UserID: user, Kind: store.RecoverySeed, PublicKey: []byte(key), VerifiedAt: &now, CreatedAt: now}
}

// Recovery exercises store.Recovery and the seat re-link of SharedWallets.
func Recovery(t *testing.T, st store.Store) {
	ctx := context.Background()
	rec := st.Recovery()

	t.Run("atomic password rotation and disable", func(t *testing.T) {
		id := newUser(t, st)
		now := time.Now().UTC()
		record := &store.OpaqueRecord{UserID: id, Username: id.String()[:20], Record: []byte{1}, CreatedAt: now, UpdatedAt: now}
		b := &store.RecoveryBundle{UserID: id, Version: 1, Nonce: make([]byte, 12), Ciphertext: []byte{1}, UpdatedAt: now}
		created, err := rec.SetPasswordRecovery(ctx, id, record, b, now)
		must(t, err)
		if !created {
			t.Fatal("missing password method")
		}
		sid := uuid.New()
		must(t, rec.CreateLoginState(ctx, &store.OpaqueLoginState{ID: sid, Username: record.Username, UserID: &id, State: []byte{1}, ExpiresAt: now.Add(time.Minute)}))
		grant := &store.RecoveryGrant{ID: uuid.New(), UserID: id, TokenHash: []byte(uuid.NewString()[:32]), ExpiresAt: now.Add(time.Minute)}
		must(t, rec.CreateGrant(ctx, grant, record.Record))
		record.Record = []byte{2}
		b.Ciphertext = []byte{2}
		b.UserID = uuid.New()
		if _, err := rec.SetPasswordRecovery(ctx, id, record, b, now); err == nil {
			t.Fatal("accepted mismatched user")
		}
		old, err := rec.GetOpaqueRecordByUser(ctx, id)
		must(t, err)
		if old.Record[0] != 1 {
			t.Fatal("changed old credential")
		}
		b.UserID = id
		_, err = rec.SetPasswordRecovery(ctx, id, record, b, now)
		must(t, err)
		if _, err := rec.TakeLoginState(ctx, sid, now); err == nil {
			t.Fatal("old login state survived rotation")
		}
		_, err = rec.ClaimGrant(ctx, grant.TokenHash, now)
		wantErr(t, err, store.ErrNotFound)
		wantErr(t, rec.CreateGrant(ctx, grant, []byte{1}), store.ErrNotFound)
		_, err = rec.SetPasswordRecovery(ctx, id, nil, nil, now)
		must(t, err)
		_, err = rec.GetBundle(ctx, id)
		wantErr(t, err, store.ErrNotFound)
		_, err = rec.GetOpaqueRecordByUser(ctx, id)
		wantErr(t, err, store.ErrNotFound)
	})

	t.Run("seed keys are unique and one per user", func(t *testing.T) {
		a, b := newUser(t, st), newUser(t, st)
		key := "seed-" + uuid.NewString()
		m := newSeed(a, key)
		must(t, rec.CreateMethod(ctx, m))
		got, err := rec.GetLiveSeed(ctx, []byte(key))
		must(t, err)
		if got.UserID != a || got.Kind != store.RecoverySeed {
			t.Fatalf("wrong method %+v", got)
		}
		wantErr(t, rec.CreateMethod(ctx, newSeed(b, key)), store.ErrConflict)
		wantErr(t, rec.CreateMethod(ctx, newSeed(a, "other-"+uuid.NewString())), store.ErrConflict)
		must(t, rec.RevokeMethod(ctx, a, m.ID, time.Now().UTC()))
		_, err = rec.GetLiveSeed(ctx, []byte(key))
		wantErr(t, err, store.ErrNotFound)
		must(t, rec.CreateMethod(ctx, newSeed(b, key)))
		list, err := rec.ListMethods(ctx, a)
		must(t, err)
		if len(list) != 1 || list[0].RevokedAt == nil {
			t.Fatalf("want one revoked method, got %+v", list)
		}
	})

	t.Run("recover device revokes the others atomically", func(t *testing.T) {
		u := newUser(t, st)
		d1, d2 := newDevice(t, st, u), newDevice(t, st, u)
		s1 := newSession(t, st, d1)
		other := newUser(t, st)
		od := newDevice(t, st, other)
		os := newSession(t, st, od)

		now := time.Now().UTC().Truncate(time.Microsecond)
		d3 := &store.Device{ID: uuid.New(), UserID: u, PublicKey: []byte("dev-" + uuid.NewString()), Platform: store.PlatformWeb, LastSeenAt: now, CreatedAt: now}
		revoked, err := rec.RecoverDevice(ctx, d3, true, now)
		must(t, err)
		if len(revoked) != 2 {
			t.Fatalf("revoked %v, want d1 and d2", revoked)
		}
		for _, id := range []uuid.UUID{d1.ID, d2.ID} {
			d, err := st.Devices().GetByID(ctx, id)
			must(t, err)
			if d.RevokedAt == nil {
				t.Fatalf("device %s not revoked", id)
			}
		}
		if d, _ := st.Devices().GetByID(ctx, d3.ID); d == nil || d.RevokedAt != nil || d.UserID != u {
			t.Fatal("new device missing or revoked")
		}
		if s, _ := st.Sessions().Get(ctx, s1); s == nil || s.RevokedAt == nil {
			t.Fatal("old session not revoked")
		}
		if s, _ := st.Sessions().Get(ctx, os); s == nil || s.RevokedAt != nil {
			t.Fatal("another user's session was revoked")
		}
		if d, _ := st.Devices().GetByID(ctx, od.ID); d == nil || d.RevokedAt != nil {
			t.Fatal("another user's device was revoked")
		}
		dup := *d3
		dup.ID = uuid.New()
		_, err = rec.RecoverDevice(ctx, &dup, false, now)
		wantErr(t, err, store.ErrConflict)

		d4 := &store.Device{ID: uuid.New(), UserID: u, PublicKey: []byte("dev-" + uuid.NewString()), Platform: store.PlatformWeb, LastSeenAt: now, CreatedAt: now}
		revoked, err = rec.RecoverDevice(ctx, d4, false, now)
		must(t, err)
		if len(revoked) != 0 {
			t.Fatalf("revokeOthers=false revoked %v", revoked)
		}
		if d, _ := st.Devices().GetByID(ctx, d3.ID); d.RevokedAt != nil {
			t.Fatal("revokeOthers=false revoked d3")
		}
	})

	t.Run("opaque records, login states, attempts, grants, bundles", func(t *testing.T) {
		a, b := newUser(t, st), newUser(t, st)
		now := time.Now().UTC().Truncate(time.Microsecond)
		name := "user_" + uuid.NewString()[:8]
		must(t, rec.PutOpaqueRecord(ctx, &store.OpaqueRecord{UserID: a, Username: name, Record: []byte("r1"), CreatedAt: now, UpdatedAt: now}))
		wantErr(t, rec.PutOpaqueRecord(ctx, &store.OpaqueRecord{UserID: b, Username: name, Record: []byte("r2"), CreatedAt: now, UpdatedAt: now}), store.ErrConflict)
		must(t, rec.PutOpaqueRecord(ctx, &store.OpaqueRecord{UserID: a, Username: name, Record: []byte("r3"), CreatedAt: now, UpdatedAt: now}))
		got, err := rec.GetOpaqueRecordByUsername(ctx, "USER_"+name[5:]) // case-insensitive
		must(t, err)
		if got.UserID != a || string(got.Record) != "r3" {
			t.Fatalf("record %+v", got)
		}
		_, err = rec.GetOpaqueRecordByUsername(ctx, "nobody_"+uuid.NewString()[:8])
		wantErr(t, err, store.ErrNotFound)

		sid := uuid.New()
		must(t, rec.CreateLoginState(ctx, &store.OpaqueLoginState{ID: sid, Username: name, UserID: &a, State: []byte("s"), ExpiresAt: now.Add(time.Minute)}))
		s, err := rec.TakeLoginState(ctx, sid, now)
		must(t, err)
		if s.UserID == nil || *s.UserID != a {
			t.Fatal("state user")
		}
		_, err = rec.TakeLoginState(ctx, sid, now)
		wantErr(t, err, store.ErrNotFound) // single use
		expired := uuid.New()
		must(t, rec.CreateLoginState(ctx, &store.OpaqueLoginState{ID: expired, Username: name, State: []byte("s"), ExpiresAt: now.Add(-time.Second)}))
		_, err = rec.TakeLoginState(ctx, expired, now)
		wantErr(t, err, store.ErrNotFound)

		for i := 1; i <= 3; i++ {
			n, err := rec.AddFailure(ctx, name, now)
			must(t, err)
			if n != i {
				t.Fatalf("failures %d, want %d", n, i)
			}
		}
		must(t, rec.SetLock(ctx, name, now.Add(time.Hour)))
		at, err := rec.GetAttempt(ctx, name)
		must(t, err)
		if at.Failures != 3 || at.LockedUntil == nil {
			t.Fatalf("attempt %+v", at)
		}
		must(t, rec.ResetAttempts(ctx, name))
		_, err = rec.GetAttempt(ctx, name)
		wantErr(t, err, store.ErrNotFound)

		hash := make([]byte, 32)
		copy(hash, uuid.New().NodeID())
		copy(hash[16:], []byte(uuid.NewString()))
		grant := &store.RecoveryGrant{ID: uuid.New(), UserID: a, TokenHash: hash, ExpiresAt: now.Add(5 * time.Minute)}
		wantErr(t, rec.CreateGrant(ctx, grant, []byte("r1")), store.ErrNotFound)
		must(t, rec.PutBundle(ctx, &store.RecoveryBundle{UserID: a, Version: 1, Nonce: make([]byte, 12), Ciphertext: []byte("paired"), UpdatedAt: now}))
		must(t, rec.CreateGrant(ctx, grant, []byte("r3")))
		g, err := rec.ClaimGrant(ctx, hash, now)
		must(t, err)
		if g.UserID != a || string(g.Ciphertext) != "paired" {
			t.Fatal("grant user")
		}
		_, err = rec.ClaimGrant(ctx, hash, now)
		wantErr(t, err, store.ErrNotFound)

		must(t, rec.PutBundle(ctx, &store.RecoveryBundle{UserID: a, Version: 1, Nonce: make([]byte, 12), Ciphertext: []byte("c1"), UpdatedAt: now}))
		must(t, rec.PutBundle(ctx, &store.RecoveryBundle{UserID: a, Version: 2, Nonce: make([]byte, 12), Ciphertext: []byte("c2"), UpdatedAt: now}))
		bd, err := rec.GetBundle(ctx, a)
		must(t, err)
		if bd.Version != 2 || string(bd.Ciphertext) != "c2" {
			t.Fatalf("bundle %+v", bd)
		}
		must(t, rec.DeleteBundle(ctx, a))
		_, err = rec.GetBundle(ctx, a)
		wantErr(t, err, store.ErrNotFound)
		must(t, rec.PurgeExpired(ctx, now))
	})

	t.Run("escrows and seat re-link", func(t *testing.T) {
		u, other := newUser(t, st), newUser(t, st)
		d1, od := newDevice(t, st, u), newDevice(t, st, other)
		now := time.Now().UTC().Truncate(time.Microsecond)
		w := &store.SharedWallet{ID: uuid.New(), Name: "w", CreatedBy: u, PolicyVersion: 1, PolicyNumerator: 1, PolicyDenominator: 2,
			PolicyRounding: "ceil", MembershipVersion: 1, KeyStatus: store.KeyNone, CreatedAt: now}
		owner := &store.SharedMember{ID: uuid.New(), WalletID: w.ID, UserID: u, DeviceID: d1.ID, DevicePublicKey: d1.PublicKey,
			Role: store.RoleOwner, Status: store.MemberActive, JoinedAt: now}
		must(t, st.SharedWallets().CreateWallet(ctx, w, owner))
		kg := &store.KeyGeneration{ID: uuid.New(), WalletID: w.ID, MembershipVersion: 1, Threshold: 1, Parties: 1, DealerMemberID: owner.ID,
			Status: store.KeygenCollectingKeys, CreatedAt: now, ExpiresAt: now.Add(time.Hour)}
		must(t, st.SharedWallets().CreateKeyGeneration(ctx, kg, []*store.KeygenParticipant{{KeygenID: kg.ID, MemberID: owner.ID, PartyIndex: 1}}))

		must(t, rec.PutShareEscrow(ctx, &store.ShareEscrow{UserID: u, WalletID: w.ID, KeygenID: kg.ID, PartyIndex: 1, Envelope: []byte("e1"), CreatedAt: now, UpdatedAt: now}))
		must(t, rec.PutShareEscrow(ctx, &store.ShareEscrow{UserID: u, WalletID: w.ID, KeygenID: kg.ID, PartyIndex: 1, Envelope: []byte("e2"), CreatedAt: now, UpdatedAt: now}))
		es, err := rec.ListShareEscrows(ctx, u)
		must(t, err)
		if len(es) != 1 || string(es[0].Envelope) != "e2" {
			t.Fatalf("share escrows %+v", es)
		}
		if es, _ := rec.ListShareEscrows(ctx, other); len(es) != 0 {
			t.Fatal("escrow visible to another user")
		}
		must(t, rec.PutPolicyEscrow(ctx, &store.PolicyEscrow{UserID: u, Chain: "bitcoin", PolicyID: "p1", WalletID: &w.ID, Envelope: []byte("p"), UpdatedAt: now}))
		must(t, rec.PutPolicyEscrow(ctx, &store.PolicyEscrow{UserID: u, Chain: "bitcoin", PolicyID: "p1", WalletID: &w.ID, Envelope: []byte("p2"), UpdatedAt: now}))
		ps, err := rec.ListPolicyEscrows(ctx, u)
		must(t, err)
		if len(ps) != 1 || string(ps[0].Envelope) != "p2" {
			t.Fatalf("policy escrows %+v", ps)
		}

		// Seat re-link: the user's membership moves to the new device; the
		// previous key goes to the history; another user is untouched.
		d2 := &store.Device{ID: uuid.New(), UserID: u, PublicKey: []byte("dev-" + uuid.NewString()), Platform: store.PlatformWeb, LastSeenAt: now, CreatedAt: now}
		_, err = rec.RecoverDevice(ctx, d2, false, now)
		must(t, err)
		at := now.Add(time.Second)
		changed, err := st.SharedWallets().RelinkMemberDevice(ctx, d2, at)
		must(t, err)
		if len(changed) != 1 || changed[0].DeviceID != d2.ID || string(changed[0].DevicePublicKey) != string(d2.PublicKey) {
			t.Fatalf("changed %+v", changed)
		}
		m, err := st.SharedWallets().GetActiveMemberByUser(ctx, w.ID, u)
		must(t, err)
		if m.DeviceID != d2.ID {
			t.Fatal("member not re-bound")
		}
		hist, err := st.SharedWallets().ListMemberDeviceKeys(ctx, owner.ID)
		must(t, err)
		if len(hist) != 1 || hist[0].DeviceID != d1.ID || string(hist[0].PublicKey) != string(d1.PublicKey) || !hist[0].UnboundAt.Equal(at) {
			t.Fatalf("history %+v", hist)
		}
		again, err := st.SharedWallets().RelinkMemberDevice(ctx, d2, at)
		must(t, err)
		if len(again) != 0 {
			t.Fatal("re-link to the same device should be a no-op")
		}
		if c, _ := st.SharedWallets().RelinkMemberDevice(ctx, od, at); len(c) != 0 {
			t.Fatal("re-link of a user without seats changed something")
		}
	})
}
