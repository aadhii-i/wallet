package btc

import (
	"context"
	"errors"
	"strings"
	"time"
)

var (
	ErrNetworkUnavailable = errors.New("Bitcoin upstream identity unavailable")
	ErrNetworkMismatch    = errors.New("Bitcoin upstream identity mismatch")
)

func Genesis(network Network) string {
	switch network {
	case NetworkMainnet:
		return "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f"
	case NetworkTestnet4:
		return "00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043"
	default:
		return ""
	}
}

// CheckNetwork checks the configured upstream, not independent consensus.
// Read traffic shares a short cache; identity requests and broadcasts force
// a new check. A failed check immediately replaces an earlier success.
func (s *Service) CheckNetwork(ctx context.Context, fresh bool) error {
	if err := ctx.Err(); err != nil {
		return ErrNetworkUnavailable
	}
	s.identityMu.Lock()
	defer s.identityMu.Unlock()
	if !fresh && s.now().Before(s.identityUntil) {
		return s.identityError
	}
	if err := ctx.Err(); err != nil {
		return ErrNetworkUnavailable
	}
	body, err := s.esplora.get(ctx, "/block-height/0")
	result := error(nil)
	if err != nil {
		result = ErrNetworkUnavailable
	} else if Genesis(s.network) == "" || strings.TrimSpace(string(body)) != Genesis(s.network) {
		result = ErrNetworkMismatch
	}
	s.identityError = result
	s.identityUntil = s.now().Add(30 * time.Second)
	if result != nil {
		s.identityUntil = s.now().Add(time.Second)
	}
	return result
}
