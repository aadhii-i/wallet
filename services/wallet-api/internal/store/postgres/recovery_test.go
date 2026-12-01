package postgres_test

import (
	"testing"

	"github.com/qdwallet/wallet-api/internal/store/storetest"
)

func TestRecoveryContract(t *testing.T) { storetest.Recovery(t, testStore(t)) }
