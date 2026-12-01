package supervisor

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"time"
)

// Client communicates with caddy-supervisor over a private Unix domain socket.
type Client struct {
	socketPath string
	httpClient *http.Client
}

func NewClient(socketPath string) *Client {
	return &Client{
		socketPath: socketPath,
		httpClient: &http.Client{
			Timeout: 45 * time.Second,
			Transport: &http.Transport{
				DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
					var d net.Dialer
					return d.DialContext(ctx, "unix", socketPath)
				},
			},
		},
	}
}

func (c *Client) doJSON(ctx context.Context, method, path string, reqBody, respBody any) error {
	var bodyReader io.Reader
	if reqBody != nil {
		b, err := json.Marshal(reqBody)
		if err != nil {
			return err
		}
		bodyReader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, "http://supervisor"+path, bodyReader)
	if err != nil {
		return err
	}
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("supervisor unix socket %s: %w", c.socketPath, err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var errObj struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(raw, &errObj) == nil && errObj.Error != "" {
			return fmt.Errorf("%s", errObj.Error)
		}
		return fmt.Errorf("supervisor status %d: %s", resp.StatusCode, string(raw))
	}
	if respBody != nil {
		if err := json.Unmarshal(raw, respBody); err != nil {
			return fmt.Errorf("decode supervisor response: %w", err)
		}
	}
	return nil
}

func (c *Client) Status(ctx context.Context) (*StatusResponse, error) {
	var res StatusResponse
	if err := c.doJSON(ctx, http.MethodGet, "/v1/status", nil, &res); err != nil {
		return nil, err
	}
	return &res, nil
}

func (c *Client) InspectBinary(ctx context.Context, binaryPath, binaryID string) (*BinaryMetadata, error) {
	var res BinaryMetadata
	req := map[string]string{"binaryPath": binaryPath, "binaryId": binaryID}
	if err := c.doJSON(ctx, http.MethodPost, "/v1/inspect-binary", req, &res); err != nil {
		return nil, err
	}
	return &res, nil
}

func (c *Client) Validate(ctx context.Context, req ValidateRequest) (*ValidateResponse, error) {
	var res ValidateResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/validate", req, &res); err != nil {
		return nil, err
	}
	return &res, nil
}

func (c *Client) ApplyConfig(ctx context.Context, req ApplyConfigRequest) (*ApplyConfigResponse, error) {
	var res ApplyConfigResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/apply-config", req, &res); err != nil {
		return nil, err
	}
	return &res, nil
}

func (c *Client) SwitchBinary(ctx context.Context, req SwitchBinaryRequest) (*SwitchBinaryResponse, error) {
	var res SwitchBinaryResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/switch-binary", req, &res); err != nil {
		return nil, err
	}
	return &res, nil
}

// DeleteBinary removes a staged (non-active) binary from the managed binaries directory.
func (c *Client) DeleteBinary(ctx context.Context, binaryID string) (*DeleteBinaryResponse, error) {
	var res DeleteBinaryResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/delete-binary", DeleteBinaryRequest{BinaryID: binaryID}, &res); err != nil {
		return nil, err
	}
	return &res, nil
}
