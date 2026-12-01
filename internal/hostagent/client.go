package hostagent

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Client struct {
	http *http.Client
}

func NewClient(socketPath string) *Client {
	return &Client{http: &http.Client{
		Timeout: 160 * time.Second,
		Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			dialer := net.Dialer{Timeout: 3 * time.Second}
			return dialer.DialContext(ctx, "unix", socketPath)
		}},
	}}
}

type ResponseError struct {
	Status  int
	Message string
}

func (e *ResponseError) Error() string {
	return e.Message
}

func (c *Client) Directories(ctx context.Context, selection Selection) (Directories, error) {
	query := url.Values{"root": {selection.Root}, "path": {selection.Path}}
	var directories Directories
	err := c.do(ctx, http.MethodGet, "/directories?"+query.Encode(), nil, &directories)
	return directories, err
}

func (c *Client) Prepare(ctx context.Context, input SiteDirectory) (string, error) {
	payload, err := json.Marshal(input)
	if err != nil {
		return "", err
	}
	var root string
	err = c.do(ctx, http.MethodPost, "/site-directory", bytes.NewReader(payload), &root)
	return root, err
}

func (c *Client) do(ctx context.Context, method, route string, body io.Reader, response any) error {
	req, err := http.NewRequestWithContext(ctx, method, "http://host-agent"+route, body)
	if err != nil {
		return err
	}
	res, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("connect to host agent: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		message, _ := io.ReadAll(io.LimitReader(res.Body, 16384))
		return &ResponseError{Status: res.StatusCode, Message: strings.TrimSpace(string(message))}
	}
	return json.NewDecoder(res.Body).Decode(response)
}
