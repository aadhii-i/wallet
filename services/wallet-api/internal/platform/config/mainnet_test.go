package config

import (
	"strings"
	"testing"
)

func TestPublicMainnetDefaultsAreOptIn(t *testing.T) {
	for _, name := range []string{"EVM_RPC_1", "EVM_RPC_8453", "EVM_RPC_42161", "EVM_RPC_137", "BTC_ESPLORA_URL", "BTC_NETWORK", "BTC_MAINNET_ESPLORA_URL", "HEDERA_MAINNET_MIRROR_URL"} {
		t.Setenv(name, "")
	}
	t.Setenv("ENABLE_PUBLIC_MAINNET_UPSTREAMS", "false")
	off, _ := Load()
	if len(off.EVMRPC[1]) != 0 || off.HederaMainnetMirrorURL != "" || off.BTCMainnetEsploraURL != "" {
		t.Fatal("mainnet defaults enabled without opt-in")
	}
	t.Setenv("ENABLE_PUBLIC_MAINNET_UPSTREAMS", "true")
	on, _ := Load()
	for _, id := range []int64{1, 8453, 42161, 137} {
		if len(on.EVMRPC[id]) != 1 {
			t.Fatal("missing individual mainnet", id)
		}
		if ProductionRelayerChains[id] {
			t.Fatal("mainnet relayer enabled")
		}
	}
	if on.BTCMainnetEsploraURL == "" || on.HederaMainnetMirrorURL == "" {
		t.Fatal("missing native mainnet defaults")
	}
	t.Setenv("EVM_RPC_8453", "operator=https://operator.invalid")
	custom, _ := Load()
	if custom.EVMRPC[8453][0].Name != "operator" {
		t.Fatal("operator upstream replaced")
	}
}
func TestHederaRejectsWrongNetworkAndInsecureUpstream(t *testing.T) {
	for _, value := range []string{"https://testnet.mirrornode.hedera.com/api/v1", "http://remote.invalid/api", "https:///missing-host"} {
		c := &Config{HederaMainnetMirrorURL: value}
		if len(c.validateHedera()) == 0 {
			t.Fatal("invalid mirror accepted")
		}
		for _, err := range c.validateHedera() {
			if strings.Contains(err, value) {
				t.Fatal("upstream URL leaked")
			}
		}
	}
}
