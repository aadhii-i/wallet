package sharedwallet

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/sha3"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/qdraccoon"
	"github.com/qdwallet/wallet-api/internal/store"
)

// Distributed key generation (ADR 0027): "contribute and add". The server is
// a relay with checks. It never sees a share or a secret piece.
//
// Rounds (status stays "dealing" until the trial signatures verify):
//
//	commit_r   32-byte commitment to r_i                              public
//	reveal_r   r_i, checked here against commit_r                       public
//	envelope   HPKE(enc‖ct) from i to every j (one request each)       only j reads it
//	commit_t   commitment to t_i, accepted after i's N envelopes       public
//	reveal_t   t_i, checked here against commit_t                       public
//	combined   fingerprint ‖ trial public key, signed by i's device    public
//	trial1..3  signing rounds of every covering T-subset (R5)          public
//
// When every trial round is in, the server combines each trial signature with
// the ordinary combiner and verifies it under the agreed key. Only then does
// the ceremony move to awaiting_provisioning, where the existing
// acknowledgement (signed over the same fingerprint and the digest of each
// party's incoming envelopes) activates the key.

var (
	ErrDkgDisabled     = errors.New("sharedwallet: distributed key generation is disabled on this server")
	ErrDkgWrongMode    = errors.New("sharedwallet: this step does not exist in this key generation's mode")
	ErrDkgOutOfOrder   = errors.New("sharedwallet: an earlier DKG round is not complete")
	ErrDkgDuplicate    = errors.New("sharedwallet: this DKG message was already submitted with different content")
	ErrDkgCommitment   = errors.New("sharedwallet: revealed value does not match its commitment")
	ErrDkgDisagreement = errors.New("sharedwallet: parties computed different keys; the key generation failed")
	// ErrDkgStaleAttempt: the trial set was restarted; sign under its current attempt.
	ErrDkgStaleAttempt = errors.New("sharedwallet: this trial attempt was restarted; continue with the current attempt")
	// ErrDkgTrialAttempts: a trial set was restarted too often; the key generation failed.
	ErrDkgTrialAttempts = errors.New("sharedwallet: a trial signing set was restarted too often; the key generation failed")
)

const (
	dkgTrialDerivationIndex = 0xffffffff
	dkgSeedBytes            = 32
	dkgTBytes               = qdraccoon.K * qdraccoon.N * 7
	dkgEnvelopeCTBytes      = qdraccoon.L*qdraccoon.N*7 + dkgSeedBytes + 16
	dkgEnvelopeBytes        = xwingEncBytes + dkgEnvelopeCTBytes
)

// WithDKG allows StartKeyGenerationMode with mode dkg (config ENABLE_DKG).
func (s *Service) WithDKG(enabled bool) *Service {
	s.enableDKG = enabled
	return s
}

func (s *Service) DKGEnabled() bool { return s.enableDKG }

// CoveringActiveSets mirrors wallet-core coveringActiveSets: T-subsets that
// together include every party, so each party's share is exercised.
func CoveringActiveSets(t, n int) [][]int {
	var sets [][]int
	for start := 0; start < n; start += t {
		seen := map[int]bool{}
		var set []int
		for k := 0; k < t; k++ {
			i := (start+k)%n + 1
			if !seen[i] {
				seen[i] = true
				set = append(set, i)
			}
		}
		sort.Ints(set)
		sets = append(sets, set)
	}
	return sets
}

func u32be(x int) []byte {
	var b [4]byte
	binary.BigEndian.PutUint32(b[:], uint32(x))
	return b[:]
}

func sha3Sum(parts ...[]byte) []byte {
	h := sha3.New256()
	for _, p := range parts {
		h.Write(p)
	}
	return h.Sum(nil)
}

// DkgCommitR / DkgCommitT mirror qd-crypto commitR / commitT.
func DkgCommitR(index int, r []byte) []byte {
	return sha3Sum([]byte("QD-dkg-commit-r"), u32be(index), r)
}

func DkgCommitT(index int, t []byte) []byte {
	return sha3Sum([]byte("QD-dkg-commit-t"), u32be(index), t)
}

// DkgTrialSID / DkgTrialMessage mirror wallet-core dkgTrialSid / dkgTrialMessage.
// Attempt 0 keeps the original form; a restarted set signs under a fresh sid.
func DkgTrialSID(keygenID uuid.UUID, setIndex, attempt int) []byte {
	suffix := "|" + strconv.Itoa(setIndex)
	if attempt != 0 {
		suffix += "|" + strconv.Itoa(attempt)
	}
	return sha3Sum([]byte("QD-dkg-trial-sid|"), []byte(keygenID.String()), []byte(suffix))
}

func DkgTrialMessage(keygenID uuid.UUID, fingerprintHex string) []byte {
	return sha3Sum([]byte("QD-dkg-trial-msg|"), []byte(keygenID.String()), []byte("|"+fingerprintHex))
}

// DkgIncomingDigest is SHA-256 over SHA-256(enc‖ct) of every envelope party
// `to` received, in sender order. It is that party's EnvelopeHash, so the
// usual acknowledgement covers exactly the envelopes it combined.
func DkgIncomingDigest(envelopes []*store.DkgMessage) []byte {
	sorted := append([]*store.DkgMessage(nil), envelopes...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].From < sorted[j].From })
	h := sha256.New()
	for _, e := range sorted {
		x := sha256.Sum256(e.Payload)
		h.Write(x[:])
	}
	return h.Sum(nil)
}

// DkgCombinedMessage is what each party's device signs after combining.
func DkgCombinedMessage(kg *store.KeyGeneration, part *store.KeygenParticipant, fingerprint, trialPK, incomingDigest []byte) []byte {
	return []byte(strings.Join([]string{
		"QDWallet-DkgCombined", "v1", kg.WalletID.String(), kg.ID.String(), part.MemberID.String(), strconv.Itoa(part.PartyIndex),
		strconv.Itoa(kg.Threshold), strconv.Itoa(kg.Parties), strconv.FormatInt(kg.MembershipVersion, 10),
		hex.EncodeToString(fingerprint), sha256Hex(trialPK), hex.EncodeToString(incomingDigest),
	}, "|"))
}

// DkgProgress is the public progress of a DKG ceremony.
type DkgProgress struct {
	Phase  string         `json:"phase"`
	Counts map[string]int `json:"counts"`
	Sets   [][]int        `json:"trialSets"`
	// Attempts is each trial set's current attempt (0 unless a device lost its round state).
	Attempts []int `json:"trialAttempts"`
}

func (s *Service) dkgProgress(ctx context.Context, kg *store.KeyGeneration) (*DkgProgress, error) {
	if kg.Mode != store.KeygenModeDKG {
		return nil, nil
	}
	counts := map[string]int{}
	for _, k := range []string{store.DkgCommitR, store.DkgRevealR, store.DkgCommitT, store.DkgRevealT, store.DkgCombined, store.DkgTrial1, store.DkgTrial2, store.DkgTrial3} {
		ms, err := s.store.SharedWallets().ListDkgMessages(ctx, kg.ID, k, -1)
		if err != nil {
			return nil, err
		}
		counts[k] = len(ms)
	}
	n := kg.Parties
	sets := CoveringActiveSets(kg.Threshold, kg.Parties)
	restarts, err := s.dkgList(ctx, kg.ID, store.DkgTrialRestart)
	if err != nil {
		return nil, err
	}
	p := &DkgProgress{Counts: counts, Sets: sets, Attempts: trialAttempts(restarts, len(sets))}
	switch {
	case kg.Status == store.KeygenCollectingKeys:
		p.Phase = "keys"
	case kg.Status != store.KeygenDealing:
		p.Phase = "done"
	case counts[store.DkgCommitR] < n:
		p.Phase = "commit_r"
	case counts[store.DkgRevealR] < n:
		p.Phase = "reveal_r"
	case counts[store.DkgCommitT] < n:
		p.Phase = "contribute"
	case counts[store.DkgRevealT] < n:
		p.Phase = "reveal_t"
	case counts[store.DkgCombined] < n:
		p.Phase = "combine"
	default:
		p.Phase = "trial"
	}
	return p, nil
}

func (s *Service) dkgFor(ctx context.Context, p *auth.Principal, walletID, keygenID uuid.UUID) (*store.SharedMember, *KeygenView, error) {
	me, v, err := s.keygenFor(ctx, p, walletID, keygenID)
	if err != nil {
		return nil, nil, err
	}
	if v.KG.Mode != store.KeygenModeDKG {
		return nil, nil, ErrDkgWrongMode
	}
	if v.Me == nil {
		return nil, nil, ErrNotInKeyGeneration
	}
	return me, v, nil
}

func (s *Service) dkgList(ctx context.Context, keygenID uuid.UUID, kind string) ([]*store.DkgMessage, error) {
	return s.store.SharedWallets().ListDkgMessages(ctx, keygenID, kind, -1)
}

// countSet counts the messages of one trial set's attempt.
func countSet(ms []*store.DkgMessage, set, attempt int) int {
	c := 0
	for _, m := range ms {
		if m.SetIndex == set && m.Attempt == attempt {
			c++
		}
	}
	return c
}

func findMsg(ms []*store.DkgMessage, from, to, set int) *store.DkgMessage {
	return findMsgAt(ms, from, to, set, 0)
}

func findMsgAt(ms []*store.DkgMessage, from, to, set, attempt int) *store.DkgMessage {
	for _, m := range ms {
		if m.From == from && m.To == to && m.SetIndex == set && m.Attempt == attempt {
			return m
		}
	}
	return nil
}

// trialAttempts gives each trial set's current attempt: one past the highest
// abandoned attempt, or 0.
func trialAttempts(restarts []*store.DkgMessage, sets int) []int {
	a := make([]int, sets)
	for _, m := range restarts {
		if m.SetIndex >= 0 && m.SetIndex < sets && m.Attempt+1 > a[m.SetIndex] {
			a[m.SetIndex] = m.Attempt + 1
		}
	}
	return a
}

func inSet(set []int, i int) bool {
	for _, x := range set {
		if x == i {
			return true
		}
	}
	return false
}

// DkgMessages returns one kind of message. Envelopes: only those addressed to the caller.
func (s *Service) DkgMessages(ctx context.Context, p *auth.Principal, walletID, keygenID uuid.UUID, kind string) ([]*store.DkgMessage, error) {
	_, v, err := s.dkgFor(ctx, p, walletID, keygenID)
	if err != nil {
		return nil, err
	}
	switch kind {
	case store.DkgEnvelope:
		return s.store.SharedWallets().ListDkgMessages(ctx, keygenID, kind, v.Me.PartyIndex)
	case store.DkgCommitR, store.DkgRevealR, store.DkgCommitT, store.DkgRevealT, store.DkgCombined, store.DkgTrial1, store.DkgTrial2, store.DkgTrial3, store.DkgTrialRestart:
		return s.dkgList(ctx, keygenID, kind)
	}
	return nil, fmt.Errorf("%w: unknown DKG message kind", ErrInvalid)
}

// DkgSubmission is one message from the caller's device.
type DkgSubmission struct {
	Kind      string
	To        int
	SetIndex  int
	Attempt   int // trial kinds: the set's attempt this message belongs to
	Payload   []byte
	Signature string // device signature (kind combined only)
}

// SubmitDkg checks and stores one message, then advances the ceremony when
// the last trial round arrives.
func (s *Service) SubmitDkg(ctx context.Context, p *auth.Principal, walletID, keygenID uuid.UUID, sub DkgSubmission) (*KeygenView, error) {
	me, v, err := s.dkgFor(ctx, p, walletID, keygenID)
	if err != nil {
		return nil, err
	}
	if v.KG.Status != store.KeygenDealing || !s.now().Before(v.KG.ExpiresAt) {
		return nil, ErrKeygenNotOpen
	}
	kg, i, n := v.KG, v.Me.PartyIndex, v.KG.Parties
	msg := &store.DkgMessage{KeygenID: keygenID, Kind: sub.Kind, From: i, Payload: sub.Payload}
	bad := func(what string) error { return fmt.Errorf("%w: %s", ErrInvalid, what) }
	need := func(kind string, want int) error {
		ms, err := s.dkgList(ctx, keygenID, kind)
		if err != nil {
			return err
		}
		if len(ms) < want {
			return ErrDkgOutOfOrder
		}
		return nil
	}

	switch sub.Kind {
	case store.DkgCommitR:
		if len(sub.Payload) != 32 {
			return nil, bad("commitment must be 32 bytes")
		}
	case store.DkgRevealR:
		if len(sub.Payload) != dkgSeedBytes {
			return nil, bad("reveal must be 32 bytes")
		}
		if err := need(store.DkgCommitR, n); err != nil {
			return nil, err
		}
		cs, err := s.dkgList(ctx, keygenID, store.DkgCommitR)
		if err != nil {
			return nil, err
		}
		if c := findMsg(cs, i, 0, 0); c == nil || !bytes.Equal(c.Payload, DkgCommitR(i, sub.Payload)) {
			return nil, ErrDkgCommitment
		}
	case store.DkgEnvelope:
		if sub.To < 1 || sub.To > n || len(sub.Payload) != dkgEnvelopeBytes {
			return nil, bad("malformed DKG envelope")
		}
		msg.To = sub.To
		if err := need(store.DkgRevealR, n); err != nil {
			return nil, err
		}
	case store.DkgCommitT:
		if len(sub.Payload) != 32 {
			return nil, bad("commitment must be 32 bytes")
		}
		if err := need(store.DkgRevealR, n); err != nil {
			return nil, err
		}
		es, err := s.dkgList(ctx, keygenID, store.DkgEnvelope)
		if err != nil {
			return nil, err
		}
		mine := 0
		for _, e := range es {
			if e.From == i {
				mine++
			}
		}
		if mine != n {
			return nil, ErrKeygenIncomplete // upload one envelope per party first
		}
	case store.DkgRevealT:
		if len(sub.Payload) != dkgTBytes {
			return nil, bad("public piece has the wrong length")
		}
		if err := need(store.DkgCommitT, n); err != nil {
			return nil, err
		}
		cs, err := s.dkgList(ctx, keygenID, store.DkgCommitT)
		if err != nil {
			return nil, err
		}
		if c := findMsg(cs, i, 0, 0); c == nil || !bytes.Equal(c.Payload, DkgCommitT(i, sub.Payload)) {
			return nil, ErrDkgCommitment
		}
	case store.DkgCombined:
		if len(sub.Payload) <= 32 {
			return nil, bad("combined message too short")
		}
		if _, err := qdraccoon.DecodePublicKey(sub.Payload[32:]); err != nil {
			return nil, bad("trial public key is malformed")
		}
		if err := need(store.DkgRevealT, n); err != nil {
			return nil, err
		}
		in, err := s.store.SharedWallets().ListDkgMessages(ctx, keygenID, store.DkgEnvelope, i)
		if err != nil {
			return nil, err
		}
		if len(in) != n {
			return nil, ErrKeygenIncomplete
		}
		sig, err := verifyDevice(me, DkgCombinedMessage(kg, v.Me, sub.Payload[:32], sub.Payload[32:], DkgIncomingDigest(in)), sub.Signature)
		if err != nil {
			return nil, err
		}
		msg.Signature = sig
	case store.DkgTrial1, store.DkgTrial2, store.DkgTrial3, store.DkgTrialRestart:
		sets := CoveringActiveSets(kg.Threshold, n)
		if sub.SetIndex < 0 || sub.SetIndex >= len(sets) || !inSet(sets[sub.SetIndex], i) {
			return nil, ErrNotSigner
		}
		set := sets[sub.SetIndex]
		msg.SetIndex, msg.Attempt = sub.SetIndex, sub.Attempt
		restarts, err := s.dkgList(ctx, keygenID, store.DkgTrialRestart)
		if err != nil {
			return nil, err
		}
		current := trialAttempts(restarts, len(sets))[sub.SetIndex]
		if sub.Kind == store.DkgTrialRestart && sub.Attempt == current-1 && findMsgAt(restarts, i, 0, sub.SetIndex, sub.Attempt) != nil {
			return s.reload(ctx, keygenID, me) // a retry of this party's own restart
		}
		if sub.Attempt != current {
			return nil, ErrDkgStaleAttempt
		}
		combined, err := s.dkgList(ctx, keygenID, store.DkgCombined)
		if err != nil {
			return nil, err
		}
		if len(combined) < n {
			return nil, ErrDkgOutOfOrder
		}
		for _, c := range combined[1:] {
			if !bytes.Equal(c.Payload, combined[0].Payload) {
				s.failDkg(ctx, p, kg, store.KeygenFailVerification, "parties disagree on the combined key")
				return nil, ErrDkgDisagreement
			}
		}
		if sub.Kind == store.DkgTrialRestart {
			if len(sub.Payload) != 0 {
				return nil, bad("a trial restart carries no payload")
			}
			// Only an unfinished attempt can be abandoned.
			r3s, err := s.dkgList(ctx, keygenID, store.DkgTrial3)
			if err != nil {
				return nil, err
			}
			if countSet(r3s, sub.SetIndex, current) >= len(set) {
				return nil, ErrDkgOutOfOrder
			}
			if current+1 >= store.MaxDkgTrialAttempts {
				s.failDkg(ctx, p, kg, store.KeygenFailTrialAttempts, fmt.Sprintf("trial set %d restarted %d times", sub.SetIndex, current+1))
				return nil, ErrDkgTrialAttempts
			}
			msg.Payload = []byte{}
			break
		}
		var prev string
		var decodeErr error
		switch sub.Kind {
		case store.DkgTrial1:
			_, decodeErr = qdraccoon.DecodeRound1(sub.Payload)
		case store.DkgTrial2:
			prev = store.DkgTrial1
			_, decodeErr = qdraccoon.DecodeRound2(i, sub.Payload, set)
		case store.DkgTrial3:
			prev = store.DkgTrial2
			_, decodeErr = qdraccoon.DecodeRound3(sub.Payload)
		}
		if decodeErr != nil {
			return nil, bad("malformed trial round message")
		}
		if prev != "" {
			ms, err := s.dkgList(ctx, keygenID, prev)
			if err != nil {
				return nil, err
			}
			if countSet(ms, sub.SetIndex, sub.Attempt) < len(set) {
				return nil, ErrDkgOutOfOrder
			}
		}
	default:
		return nil, bad("unknown DKG message kind")
	}

	if err := s.store.SharedWallets().PutDkgMessage(ctx, msg, s.now()); err != nil {
		if !errors.Is(err, store.ErrConflict) {
			return nil, mapKeygenErr(err)
		}
		// A retry of the same message is fine; different content is not.
		prev, lerr := s.store.SharedWallets().ListDkgMessages(ctx, keygenID, msg.Kind, msg.To)
		if lerr != nil {
			return nil, lerr
		}
		if old := findMsgAt(prev, msg.From, msg.To, msg.SetIndex, msg.Attempt); old == nil || !bytes.Equal(old.Payload, msg.Payload) {
			return nil, ErrDkgDuplicate
		}
	}
	if sub.Kind == store.DkgCombined {
		s.record(ctx, p.UserID, "shared_wallet.keygen.dkg_combined", "shared_wallet", walletID.String(), map[string]any{
			"keygen": keygenID.String(), "participant": me.ID.String(), "fingerprint": hex.EncodeToString(sub.Payload[:32]),
		})
	}
	if sub.Kind == store.DkgTrialRestart {
		s.record(ctx, p.UserID, "shared_wallet.keygen.dkg_trial_restarted", "shared_wallet", walletID.String(), map[string]any{
			"keygen": keygenID.String(), "participant": me.ID.String(), "set": sub.SetIndex, "attempt": sub.Attempt + 1,
		})
	}
	if sub.Kind == store.DkgTrial3 {
		if err := s.finishDkgIfReady(ctx, p, kg); err != nil {
			return nil, err
		}
	}
	return s.reload(ctx, keygenID, me)
}

func (s *Service) failDkg(ctx context.Context, p *auth.Principal, kg *store.KeyGeneration, reason, detail string) {
	if _, err := s.store.SharedWallets().FailKeyGeneration(ctx, kg.ID, reason, s.now()); err == nil {
		s.record(ctx, p.UserID, "shared_wallet.keygen.failed", "shared_wallet", kg.WalletID.String(),
			map[string]any{"keygen": kg.ID.String(), "reason": reason, "detail": detail})
	}
}

// finishDkgIfReady verifies every trial signature once all trial rounds are
// in, then hands the ceremony to the ordinary acknowledgement step.
func (s *Service) finishDkgIfReady(ctx context.Context, p *auth.Principal, kg *store.KeyGeneration) error {
	sets := CoveringActiveSets(kg.Threshold, kg.Parties)
	restarts, err := s.dkgList(ctx, kg.ID, store.DkgTrialRestart)
	if err != nil {
		return err
	}
	attempts := trialAttempts(restarts, len(sets))
	r3s, err := s.dkgList(ctx, kg.ID, store.DkgTrial3)
	if err != nil {
		return err
	}
	for si, set := range sets {
		if countSet(r3s, si, attempts[si]) < len(set) {
			return nil // not yet
		}
	}
	r1s, err := s.dkgList(ctx, kg.ID, store.DkgTrial1)
	if err != nil {
		return err
	}
	r2s, err := s.dkgList(ctx, kg.ID, store.DkgTrial2)
	if err != nil {
		return err
	}
	combined, err := s.dkgList(ctx, kg.ID, store.DkgCombined)
	if err != nil {
		return err
	}
	fp, pkBytes := combined[0].Payload[:32], combined[0].Payload[32:]
	pk, err := qdraccoon.DecodePublicKey(pkBytes)
	if err != nil {
		return err
	}
	fpHex := hex.EncodeToString(fp)
	for si, set := range sets {
		req := &qdraccoon.Request{Act: set, DerivationIndex: dkgTrialDerivationIndex}
		at := attempts[si]
		copy(req.SID[:], DkgTrialSID(kg.ID, si, at))
		copy(req.Msg[:], DkgTrialMessage(kg.ID, fpHex))
		var r1 []*qdraccoon.Round1
		var r2 []*qdraccoon.Round2
		var r3 []qdraccoon.PolyVec
		for _, from := range set {
			a, b, c := findMsgAt(r1s, from, 0, si, at), findMsgAt(r2s, from, 0, si, at), findMsgAt(r3s, from, 0, si, at)
			if a == nil || b == nil || c == nil {
				return nil
			}
			x1, e1 := qdraccoon.DecodeRound1(a.Payload)
			x2, e2 := qdraccoon.DecodeRound2(from, b.Payload, set)
			x3, e3 := qdraccoon.DecodeRound3(c.Payload)
			if e1 != nil || e2 != nil || e3 != nil {
				return fmt.Errorf("%w: malformed trial round message", ErrInvalid)
			}
			r1, r2, r3 = append(r1, x1), append(r2, x2), append(r3, x3)
		}
		sig, err := qdraccoon.Combine(pk, req, r1, r2, r3)
		if err != nil || !qdraccoon.Verify(pk, req.Msg[:], sig) {
			s.failDkg(ctx, p, kg, store.KeygenFailVerification, fmt.Sprintf("trial signature of set %d did not verify", si))
			return ErrDkgDisagreement
		}
	}
	if kg.ReplacesKeygenID != nil {
		// Funds may have arrived at the old accounts while the ceremony ran.
		w, err := s.store.SharedWallets().GetWallet(ctx, kg.WalletID)
		if err != nil {
			return err
		}
		if err := s.checkAccountsEmpty(ctx, w); err != nil {
			s.failDkg(ctx, p, kg, store.KeygenFailOldAccountsFunded, err.Error())
			return err
		}
	}
	_, parts, err := s.store.SharedWallets().GetKeyGeneration(ctx, kg.ID)
	if err != nil {
		return err
	}
	hashes := map[uuid.UUID][]byte{}
	for _, part := range parts {
		in, err := s.store.SharedWallets().ListDkgMessages(ctx, kg.ID, store.DkgEnvelope, part.PartyIndex)
		if err != nil {
			return err
		}
		hashes[part.MemberID] = DkgIncomingDigest(in)
	}
	if _, err := s.store.SharedWallets().CompleteDkg(ctx, kg.ID, fp, hashes, s.now()); err != nil {
		if errors.Is(err, store.ErrKeygenClosed) {
			return nil // a concurrent final submission already completed it
		}
		return mapKeygenErr(err)
	}
	s.record(ctx, p.UserID, "shared_wallet.keygen.dkg_verified", "shared_wallet", kg.WalletID.String(), map[string]any{
		"keygen": kg.ID.String(), "fingerprint": fpHex, "trialSets": len(sets),
	})
	return nil
}
