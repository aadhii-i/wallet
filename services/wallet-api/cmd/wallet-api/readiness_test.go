package main

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"
)

func TestReadiness(t *testing.T) {
	down := true
	ping := func(ctx context.Context) error {
		d, ok := ctx.Deadline()
		if !ok || time.Until(d) > 2*time.Second {
			t.Fatal("missing ping deadline")
		}
		if down {
			return errors.New("sensitive connection detail")
		}
		return nil
	}
	for _, status := range []int{503, 200} {
		w := httptest.NewRecorder()
		readiness(ping)(w, httptest.NewRequest("GET", "/readyz", nil))
		if w.Code != status || w.Body.Len() != 0 {
			t.Fatal("incorrect readiness or leaked details")
		}
		down = false
	}
}
