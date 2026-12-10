package memory_test

import (
	"testing"

	"github.com/qdwallet/wallet-api/internal/store/memory"
	"github.com/qdwallet/wallet-api/internal/store/storetest"
)

func TestDkgContract(t *testing.T) { storetest.Dkg(t, memory.New()) }
