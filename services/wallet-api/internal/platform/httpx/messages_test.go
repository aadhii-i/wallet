package httpx

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func TestMessagePrefix(t *testing.T) {
	type batch struct {
		Base     int
		Cursor   string
		Messages []string
	}
	get := func(scope, query string, items ...string) batch {
		w := httptest.NewRecorder()
		WriteMessages(w, httptest.NewRequest("GET", "/room?"+query, nil), scope, items)
		var v batch
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &v) != nil || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatal("unreadable response")
		}
		return v
	}
	first := get("epoch", "sync=1", "one", "two")
	query := "sync=1&cursor=" + first.Cursor
	if next := get("epoch", query, "one", "two", "three"); next.Base != 2 || len(next.Messages) != 1 || next.Messages[0] != "three" {
		t.Fatal("append")
	}
	if same := get("epoch", query, "one", "two"); same.Base != 2 || same.Messages == nil || len(same.Messages) != 0 {
		t.Fatal("unchanged")
	}
	for _, v := range []batch{
		get("other", query, "one", "two"), get("epoch", query, "two", "one"),
		get("epoch", query, "one", "changed"), get("epoch", query, "one"),
		get("epoch", query, "one", "late", "two"), get("epoch", query, "two", "three"),
		get("epoch", "sync=1&cursor=malformed", "one", "two"),
	} {
		if v.Base != 0 || len(v.Messages) == 0 {
			t.Fatal("missing reset")
		}
	}
	if old := get("epoch", "", "one", "two"); old.Cursor != "" || len(old.Messages) != 2 {
		t.Fatal("legacy reader")
	}
}
