package supervisor

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
)

type Server struct {
	mgr        *Manager
	socketPath string
	httpServer *http.Server
	listener   net.Listener
}

func NewServer(mgr *Manager, socketPath string) *Server {
	s := &Server{
		mgr:        mgr,
		socketPath: socketPath,
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/status", s.handleStatus)
	mux.HandleFunc("POST /v1/inspect-binary", s.handleInspectBinary)
	mux.HandleFunc("POST /v1/validate", s.handleValidate)
	mux.HandleFunc("POST /v1/apply-config", s.handleApplyConfig)
	mux.HandleFunc("POST /v1/switch-binary", s.handleSwitchBinary)
	mux.HandleFunc("POST /v1/delete-binary", s.handleDeleteBinary)

	s.httpServer = &http.Server{
		Handler: mux,
	}
	return s
}

func (s *Server) Start() error {
	if err := os.MkdirAll(filepath.Dir(s.socketPath), 0o750); err != nil {
		return fmt.Errorf("mkdir socket dir: %w", err)
	}
	_ = os.Remove(s.socketPath)
	ln, err := net.Listen("unix", s.socketPath)
	if err != nil {
		return fmt.Errorf("listen unix %s: %w", s.socketPath, err)
	}
	_ = os.Chmod(s.socketPath, 0o660)
	s.listener = ln
	go func() {
		_ = s.httpServer.Serve(ln)
	}()
	return nil
}

func (s *Server) Shutdown(ctx context.Context) error {
	err := s.httpServer.Shutdown(ctx)
	_ = os.Remove(s.socketPath)
	return err
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.mgr.Status(r.Context()))
}

func (s *Server) handleInspectBinary(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BinaryPath string `json:"binaryPath"`
		BinaryID   string `json:"binaryId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	meta, err := InspectBinary(r.Context(), req.BinaryPath, req.BinaryID)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, meta)
}

func (s *Server) handleValidate(w http.ResponseWriter, r *http.Request) {
	var req ValidateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	res := s.mgr.Validate(r.Context(), req)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleApplyConfig(w http.ResponseWriter, r *http.Request) {
	var req ApplyConfigRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	res := s.mgr.ApplyConfig(r.Context(), req)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleSwitchBinary(w http.ResponseWriter, r *http.Request) {
	var req SwitchBinaryRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	res := s.mgr.SwitchBinary(r.Context(), req)
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleDeleteBinary(w http.ResponseWriter, r *http.Request) {
	var req DeleteBinaryRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	res := s.mgr.DeleteBinary(r.Context(), req)
	if !res.OK {
		writeJSON(w, http.StatusConflict, map[string]string{"error": res.Error})
		return
	}
	writeJSON(w, http.StatusOK, res)
}
