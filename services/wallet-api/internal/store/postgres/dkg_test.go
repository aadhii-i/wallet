package postgres_test

import (
	"testing"

	"github.com/qdwallet/wallet-api/internal/store/storetest"
)

func TestDkgContract(t *testing.T) { storetest.Dkg(t, testStore(t)) }
