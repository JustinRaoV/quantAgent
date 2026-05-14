package repository

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"time"
)

// newProviderHTTPClient builds the http.Client used by external market-data
// providers (Eastmoney / Tencent / Sina).
//
// Eastmoney's CDN routes different hostnames to different healthy address
// families: push2.eastmoney.com works over IPv4 but EOFs over IPv6, while
// 82.push2.eastmoney.com is the opposite. Default Go dialing uses Happy
// Eyeballs which often picks the wrong family and stays there. We work
// around this by maintaining two single-family transports and alternating
// between them on retry, so each request gets at most one attempt per family
// before we give up.
//
// Retries also cover transient errors (mid-stream EOF, connection reset,
// timeouts) on idempotent requests.
func newProviderHTTPClient() *http.Client {
	return &http.Client{
		Timeout: 30 * time.Second,
		Transport: &dualStackRetryTransport{
			v4:          singleStackTransport("tcp4"),
			v6:          singleStackTransport("tcp6"),
			maxAttempts: 4,
		},
	}
}

func singleStackTransport(network string) *http.Transport {
	dialer := &net.Dialer{
		Timeout:   8 * time.Second,
		KeepAlive: 30 * time.Second,
	}
	return &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			return dialer.DialContext(ctx, network, addr)
		},
		MaxIdleConns:          50,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   8 * time.Second,
		ResponseHeaderTimeout: 15 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
	}
}

// dualStackRetryTransport routes requests through alternating IPv4 / IPv6
// transports on retry, so each address family gets a fair chance even when
// one side EOFs after a successful TLS handshake.
//
// Only GET/HEAD are retried (other methods may have non-replayable bodies).
// Application-level errors (HTTP 4xx/5xx responses) are passed through.
type dualStackRetryTransport struct {
	v4          http.RoundTripper
	v6          http.RoundTripper
	maxAttempts int
}

func (r *dualStackRetryTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Method != http.MethodGet && req.Method != http.MethodHead {
		// Default to IPv4 for non-idempotent calls; no retry.
		return r.v4.RoundTrip(req)
	}

	// Alternate v4 → v6 → v4 → v6, so two attempts cover both families.
	order := []http.RoundTripper{r.v4, r.v6}

	var lastErr error
	backoff := 200 * time.Millisecond
	for attempt := 0; attempt < r.maxAttempts; attempt++ {
		t := order[attempt%2]
		resp, err := t.RoundTrip(req)
		if err == nil {
			return resp, nil
		}
		lastErr = err
		if !isTransient(err) || req.Context().Err() != nil {
			return nil, err
		}
		if attempt+1 == r.maxAttempts {
			break
		}
		select {
		case <-time.After(backoff):
		case <-req.Context().Done():
			return nil, req.Context().Err()
		}
		backoff *= 2
	}
	return nil, lastErr
}

// isTransient reports whether err is the kind of mid-stream failure that's
// worth a retry: connection reset, closed before response, dial timeout.
func isTransient(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	var opErr *net.OpError
	if errors.As(err, &opErr) {
		return true
	}
	return false
}
