package btc

import (
	"context"
	"os"
	"testing"
	"time"
)

// Explicitly enabled read-only integration probe. No address lookup, signing,
// funding or broadcast is performed. These public URLs contain no credentials.
func TestPublicEsploraReadiness(t *testing.T) {
	if os.Getenv("QD_BITCOIN_READONLY_PROBE") != "1" {
		t.Skip("public read-only probes require explicit opt-in")
	}
	for network, upstream := range map[Network]string{
		NetworkMainnet:  "https://blockstream.info/api",
		NetworkTestnet4: "https://blockstream.info/testnet4/api",
	} {
		t.Run(string(network), func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
			defer cancel()
			svc := NewService(NewEsplora(EsploraConfig{BaseURL: upstream}), network, 1, 500, nil)
			if err := svc.CheckNetwork(ctx, true); err != nil {
				t.Fatal("public upstream network identity could not be verified")
			}
			quote, err := svc.Fees(ctx)
			if err != nil || !quote.Live || quote.Capped || quote.TipHeight <= 0 {
				t.Fatal("public upstream did not provide a usable live fee quote")
			}
		})
	}
}
