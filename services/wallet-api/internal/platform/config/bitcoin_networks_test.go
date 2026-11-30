package config

import (
	"strings"
	"testing"
)

func TestBitcoinUpstreamsAreIndependentAndLegacyCompatible(t *testing.T) {
	c := &Config{KeyManager: KeyManagerLocalDev, AppEnv: EnvDevelopment, BTCEsploraURL: "https://legacy.invalid/api", BTCNetwork: BitcoinNetworkTestnet4, BTCMainnetEsploraURL: "https://mainnet.invalid/api"}
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	upstreams := c.BitcoinUpstreams()
	if len(upstreams) != 2 || upstreams[BitcoinNetworkTestnet4] != c.BTCEsploraURL || upstreams[BitcoinNetworkMainnet] != c.BTCMainnetEsploraURL {
		t.Fatal("networks were not independently configured")
	}
	c.BTCTestnet4EsploraURL = "https://other.invalid/api"
	if err := c.Validate(); err == nil || !strings.Contains(err.Error(), "conflicts") {
		t.Fatal("conflicting legacy setting accepted")
	}
}

func TestBitcoinConfigurationFailsClosedInDevelopment(t *testing.T) {
	for _, tc := range []struct{ name, main, testnet, legacy, network string }{
		{name: "insecure remote", main: "http://example.invalid/api"},
		{name: "missing host", testnet: "https:///api"},
		{name: "fragment", main: "https://example.invalid/api#wrong"},
		{name: "unbound legacy", legacy: "https://example.invalid/api"},
		{name: "unknown network", legacy: "https://example.invalid/api", network: "unknown"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := &Config{KeyManager: KeyManagerLocalDev, AppEnv: EnvDevelopment, BTCMainnetEsploraURL: tc.main, BTCTestnet4EsploraURL: tc.testnet, BTCEsploraURL: tc.legacy, BTCNetwork: tc.network}
			if c.Validate() == nil {
				t.Fatal("invalid Bitcoin setting accepted")
			}
		})
	}
}

func TestBitcoinExplicitEnvironmentAndDisabledDefault(t *testing.T) {
	for _, name := range []string{"BTC_ESPLORA_URL", "BTC_NETWORK", "BTC_MAINNET_ESPLORA_URL", "BTC_TESTNET4_ESPLORA_URL"} {
		t.Setenv(name, "")
	}
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.BTCEnabled() {
		t.Fatal("Bitcoin enabled without a configured upstream")
	}
	t.Setenv("BTC_MAINNET_ESPLORA_URL", "https://mainnet.invalid/api")
	t.Setenv("BTC_TESTNET4_ESPLORA_URL", "https://testnet.invalid/api")
	c, err = Load()
	if err != nil {
		t.Fatal(err)
	}
	if !c.BTCEnabled() || len(c.BitcoinUpstreams()) != 2 {
		t.Fatal("explicit environment did not configure both networks")
	}
}
