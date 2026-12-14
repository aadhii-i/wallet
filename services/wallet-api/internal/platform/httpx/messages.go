package httpx

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
)

// WriteMessages runs only AFTER authorization and recipient filtering. A
// cursor is a bandwidth hint, never a grant or a substitute for signatures.
// Recompute over the actual ordered prefix so late inserts, pruning, changed
// rows and moving history windows force a complete replacement.
func WriteMessages[T any](w http.ResponseWriter, r *http.Request, scope string, rows []T) {
	w.Header().Set("Cache-Control", "private, no-store")
	if rows == nil {
		rows = []T{}
	}
	if r.URL.Query().Get("sync") != "1" {
		WriteJSON(w, http.StatusOK, map[string]any{"messages": rows})
		return
	}
	hint := r.URL.Query().Get("cursor")
	n, _, _ := strings.Cut(hint, ".")
	count, _ := strconv.Atoi(n)
	h := sha256.New()
	enc := json.NewEncoder(h)
	_ = enc.Encode([]string{"chamelo-message-prefix-v1", scope})
	token := func(size int) string { return strconv.Itoa(size) + "." + hex.EncodeToString(h.Sum(nil)) }
	start := 0
	for i := range rows {
		if err := enc.Encode(rows[i]); err != nil {
			InternalError(w, r, "INTERNAL", "")
			return
		}
		if i+1 == count && hint == token(count) {
			start = count
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"messages": rows[start:], "base": start, "cursor": token(len(rows))})
}
