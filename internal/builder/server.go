package builder

import (
	"encoding/json"
	"errors"
	"net/http"
)

type Server struct {
	worker *Worker
}

func NewServer(worker *Worker) *http.ServeMux {
	s := &Server{worker: worker}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.handleHealth)
	mux.HandleFunc("POST /v1/builds", s.handleSubmit)
	mux.HandleFunc("GET /v1/builds/{jobId}", s.handleGet)
	mux.HandleFunc("DELETE /v1/artifacts/{jobId}", s.handleDeleteArtifacts)
	return mux
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleSubmit(w http.ResponseWriter, r *http.Request) {
	var req BuildRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	st, err := s.worker.Submit(req)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusAccepted, st)
}

func (s *Server) handleGet(w http.ResponseWriter, r *http.Request) {
	jobID := r.PathValue("jobId")
	st, ok := s.worker.GetJob(jobID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "build job not found"})
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleDeleteArtifacts(w http.ResponseWriter, r *http.Request) {
	err := s.worker.DeleteArtifacts(r.PathValue("jobId"))
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	case errors.Is(err, ErrJobInProgress):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	}
}
