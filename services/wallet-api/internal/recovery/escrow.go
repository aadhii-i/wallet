// Package recovery serves ADR 0025's escrows and password recovery. Escrows
// are ciphertext made on the client under keys derived from the user's
// recovery phrase; the server stores and returns them and cannot open them.
package recovery

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/qdwallet/wallet-api/internal/auth"
	"github.com/qdwallet/wallet-api/internal/platform/httpx"
	"github.com/qdwallet/wallet-api/internal/store"
)

const (
	// MaxShareEscrowBytes matches the share_escrows.envelope limit (migration 00018).
	MaxShareEscrowBytes = 64 << 10
	// MaxPolicyEscrowBytes matches the policy_escrows.envelope limit.
	MaxPolicyEscrowBytes = 1 << 20
)

var policyIDPattern = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)

// Handlers serves the escrow endpoints. Mount them behind the auth middleware.
type Handlers struct {
	st  store.Store
	now func() time.Time
}

func NewHandlers(st store.Store) *Handlers {
	return &Handlers{st: st, now: func() time.Time { return time.Now().UTC() }}
}

// EscrowRoutes mounts the escrow endpoints (authenticated).
func (h *Handlers) EscrowRoutes(r chi.Router) {
	r.Get("/v1/recovery/share-escrows", h.listShareEscrows)
	r.Put("/v1/recovery/share-escrows/{keygenId}", h.putShareEscrow)
	r.Get("/v1/recovery/policy-escrows", h.listPolicyEscrows)
	r.Put("/v1/recovery/policy-escrows/{chain}/{policyId}", h.putPolicyEscrow)
}

func decodeLimited(r *http.Request, limit int64, v any) error {
	b, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return err
	}
	if int64(len(b)) > limit {
		return errTooLarge
	}
	return json.Unmarshal(b, v)
}

var errTooLarge = errors.New("recovery: request too large")

type putShareEscrowRequest struct {
	WalletID   string `json:"walletId"`
	PartyIndex int    `json:"partyIndex"`
	Envelope   string `json:"envelope"`
}

// putShareEscrow stores the caller's encrypted share for a key generation in
// which the caller holds exactly that party slot.
func (h *Handlers) putShareEscrow(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	keygenID, err := uuid.Parse(chi.URLParam(r, "keygenId"))
	if err != nil {
		httpx.NotFound(w, r, "NOT_FOUND", "")
		return
	}
	var req putShareEscrowRequest
	if err := decodeLimited(r, 2*MaxShareEscrowBytes, &req); err != nil || req.Envelope == "" || req.PartyIndex < 1 {
		httpx.BadRequest(w, r, "INVALID_BODY", "walletId, partyIndex and envelope are required")
		return
	}
	if len(req.Envelope) > MaxShareEscrowBytes {
		httpx.BadRequest(w, r, "TOO_LARGE", "envelope is too large")
		return
	}
	walletID, err := uuid.Parse(req.WalletID)
	if err != nil {
		httpx.BadRequest(w, r, "INVALID_BODY", "invalid walletId")
		return
	}
	member, err := h.st.SharedWallets().GetActiveMemberByUser(r.Context(), walletID, p.UserID)
	if err != nil {
		httpx.NotFound(w, r, "NOT_FOUND", "")
		return
	}
	kg, parts, err := h.st.SharedWallets().GetKeyGeneration(r.Context(), keygenID)
	if err != nil || kg.WalletID != walletID {
		httpx.NotFound(w, r, "NOT_FOUND", "")
		return
	}
	holds := false
	for _, part := range parts {
		if part.MemberID == member.ID && part.PartyIndex == req.PartyIndex {
			holds = true
		}
	}
	if !holds {
		httpx.Forbidden(w, r, "NOT_YOUR_SHARE", "You do not hold this party slot in this key generation")
		return
	}
	now := h.now()
	if err := h.st.Recovery().PutShareEscrow(r.Context(), &store.ShareEscrow{
		UserID: p.UserID, WalletID: walletID, KeygenID: keygenID, PartyIndex: req.PartyIndex,
		Envelope: []byte(req.Envelope), CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handlers) listShareEscrows(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	list, err := h.st.Recovery().ListShareEscrows(r.Context(), p.UserID)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, e := range list {
		out = append(out, map[string]any{
			"walletId": e.WalletID.String(), "keygenId": e.KeygenID.String(), "partyIndex": e.PartyIndex,
			"envelope": string(e.Envelope), "updatedAt": e.UpdatedAt.UTC().Format(time.RFC3339),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"escrows": out})
}

type putPolicyEscrowRequest struct {
	WalletID *string `json:"walletId"`
	Envelope string  `json:"envelope"`
}

func (h *Handlers) putPolicyEscrow(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	chain, policyID := chi.URLParam(r, "chain"), chi.URLParam(r, "policyId")
	if (chain != "bitcoin" && chain != "hedera") || !policyIDPattern.MatchString(policyID) {
		httpx.NotFound(w, r, "NOT_FOUND", "")
		return
	}
	var req putPolicyEscrowRequest
	if err := decodeLimited(r, 2*MaxPolicyEscrowBytes, &req); err != nil || req.Envelope == "" {
		httpx.BadRequest(w, r, "INVALID_BODY", "envelope is required")
		return
	}
	if len(req.Envelope) > MaxPolicyEscrowBytes {
		httpx.BadRequest(w, r, "TOO_LARGE", "envelope is too large")
		return
	}
	var walletID *uuid.UUID
	if req.WalletID != nil {
		id, err := uuid.Parse(*req.WalletID)
		if err != nil {
			httpx.BadRequest(w, r, "INVALID_BODY", "invalid walletId")
			return
		}
		if _, err := h.st.SharedWallets().GetActiveMemberByUser(r.Context(), id, p.UserID); err != nil {
			httpx.NotFound(w, r, "NOT_FOUND", "")
			return
		}
		walletID = &id
	}
	if err := h.st.Recovery().PutPolicyEscrow(r.Context(), &store.PolicyEscrow{
		UserID: p.UserID, Chain: chain, PolicyID: policyID, WalletID: walletID, Envelope: []byte(req.Envelope), UpdatedAt: h.now(),
	}); err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handlers) listPolicyEscrows(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	list, err := h.st.Recovery().ListPolicyEscrows(r.Context(), p.UserID)
	if err != nil {
		httpx.InternalError(w, r, "INTERNAL", "")
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, e := range list {
		item := map[string]any{"chain": e.Chain, "policyId": e.PolicyID, "envelope": string(e.Envelope), "updatedAt": e.UpdatedAt.UTC().Format(time.RFC3339)}
		if e.WalletID != nil {
			item["walletId"] = e.WalletID.String()
		}
		out = append(out, item)
	}
	httpx.WriteJSON(w, http.StatusOK, map[string]any{"escrows": out})
}
