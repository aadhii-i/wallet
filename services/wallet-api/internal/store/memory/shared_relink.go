package memory

import (
	"context"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/store"
)

// RelinkMemberDevice implements store.SharedWallets (ADR 0025) under the
// single shared-wallet lock, so it is atomic with votes and membership changes.
func (s *sharedStore) RelinkMemberDevice(ctx context.Context, d *store.Device, at time.Time) ([]*store.SharedMember, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var changed []*store.SharedMember
	for _, m := range s.members {
		if m.UserID != d.UserID || m.Status == store.MemberRevoked || m.DeviceID == d.ID {
			continue
		}
		since := m.JoinedAt
		for _, k := range s.deviceKeys[m.ID] {
			if k.DeviceID == m.DeviceID {
				return nil, store.ErrConflict
			}
			if k.UnboundAt.After(since) {
				since = k.UnboundAt
			}
		}
		s.deviceKeys[m.ID] = append(s.deviceKeys[m.ID], &store.MemberDeviceKey{
			MemberID: m.ID, DeviceID: m.DeviceID, PublicKey: append([]byte(nil), m.DevicePublicKey...), BoundAt: since, UnboundAt: at,
		})
		m.DeviceID, m.DevicePublicKey = d.ID, append([]byte(nil), d.PublicKey...)
		cp := *m
		changed = append(changed, &cp)
	}
	sort.Slice(changed, func(i, j int) bool { return changed[i].WalletID.String() < changed[j].WalletID.String() })
	return changed, nil
}

func (s *sharedStore) ListMemberDeviceKeys(ctx context.Context, memberID uuid.UUID) ([]*store.MemberDeviceKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]*store.MemberDeviceKey, 0, len(s.deviceKeys[memberID]))
	for _, k := range s.deviceKeys[memberID] {
		cp := *k
		out = append(out, &cp)
	}
	return out, nil
}
