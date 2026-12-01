package panel

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/labstack/echo/v5"

	"caddy-panel/internal/auth"
	"caddy-panel/internal/hostagent"
)

type Handler struct {
	svc        *Service
	authMgr    *auth.Manager
	webDistDir string
}

func NewHandler(svc *Service, authMgr *auth.Manager, webDistDir string) *Handler {
	return &Handler{
		svc:        svc,
		authMgr:    authMgr,
		webDistDir: webDistDir,
	}
}

func (h *Handler) RegisterRoutes(e *echo.Echo) {
	e.Use(h.authMgr.Middleware())

	api := e.Group("/api/v1")

	// Auth
	api.POST("/auth/login", h.handleLogin)
	api.POST("/auth/logout", h.handleLogout)
	api.GET("/auth/me", h.handleMe)

	// Draft & Visual/Raw Editing
	api.GET("/draft", h.handleGetDraft)
	api.GET("/draft/file", h.handleGetDraftFile)
	api.POST("/draft/preview-patch", h.handlePreviewPatch)
	api.PUT("/draft", h.handleSaveDraft)
	api.POST("/draft/sites", h.handleCreateSite)
	api.GET("/host-directories", h.handleHostDirectories)
	api.POST("/draft/reset", h.handleResetDraft)
	api.POST("/draft/validate", h.handleValidateDraft)

	// Publish, History & Rollback
	api.POST("/publish", h.handlePublish)
	api.GET("/revisions", h.handleListRevisions)
	api.GET("/revisions/:rev", h.handleGetRevision)
	api.POST("/revisions/:rev/rollback", h.handleRollback)

	// Plugins, Builds & Binaries
	api.GET("/plugins/packages", h.handleSearchPlugins)
	api.POST("/plugins/builds", h.handleStartBuild)
	api.GET("/binaries", h.handleListBinaries)
	api.POST("/binaries/:binaryId/validate", h.handleValidateBinary)
	api.POST("/binaries/:binaryId/switch", h.handleSwitchBinary)
	api.DELETE("/binaries/:binaryId", h.handleDeleteBinary)

	// Tasks, Runtime & Audit Logs
	api.GET("/tasks", h.handleListTasks)
	api.GET("/tasks/:taskId", h.handleGetTask)
	api.GET("/runtime/status", h.handleRuntimeStatus)
	api.GET("/audit-logs", h.handleListAuditLogs)

	// Same-origin SPA static file server
	if h.webDistDir != "" {
		e.GET("/*", h.handleSPA)
	}
}

func respondErr(c *echo.Context, err error) error {
	var apiErr *APIError
	if errors.As(err, &apiErr) {
		return c.JSON(apiErr.HTTPStatus, apiErr)
	}
	return c.JSON(http.StatusInternalServerError, map[string]any{
		"code":    "INTERNAL_ERROR",
		"message": err.Error(),
	})
}

func (h *Handler) handleLogin(c *echo.Context) error {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": "Invalid request payload"})
	}

	rawToken, sess, err := h.authMgr.Login(
		c.Request().Context(),
		strings.TrimSpace(req.Username),
		req.Password,
		c.RealIP(),
		c.Request().UserAgent(),
	)
	if err != nil {
		h.svc.recordAudit(c.Request().Context(), "auth.login", defaultStr(req.Username, "admin"), "failed", "Admin sign-in failed: invalid credentials", defaultStr(req.Username, "admin"), c.RealIP())
		return c.JSON(http.StatusUnauthorized, map[string]any{
			"code":    "INVALID_CREDENTIALS",
			"message": "Invalid username or password",
		})
	}

	c.SetCookie(&http.Cookie{
		Name:     auth.SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Expires:  sess.ExpiresAt,
	})
	actor := defaultStr(strings.TrimSpace(req.Username), "admin")
	h.svc.recordAudit(c.Request().Context(), "auth.login", actor, "success", "Admin signed in", actor, c.RealIP())

	return c.JSON(http.StatusOK, map[string]any{
		"authenticated": true,
		"username":      actor,
		"csrfToken":     sess.CsrfToken,
	})
}

func (h *Handler) handleLogout(c *echo.Context) error {
	if ck, err := c.Cookie(auth.SessionCookieName); err == nil {
		_ = h.authMgr.Logout(c.Request().Context(), ck.Value)
	}
	c.SetCookie(&http.Cookie{
		Name:     auth.SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
	return c.JSON(http.StatusOK, map[string]any{"ok": true})
}

func (h *Handler) handleMe(c *echo.Context) error {
	sc, err := h.authMgr.AuthenticateRequest(c)
	if err != nil {
		return c.JSON(http.StatusOK, map[string]any{
			"authenticated": false,
		})
	}
	return c.JSON(http.StatusOK, map[string]any{
		"authenticated": true,
		"username":      sc.Username,
		"csrfToken":     sc.CSRFToken,
	})
}

func (h *Handler) handleGetDraft(c *echo.Context) error {
	res, err := h.svc.GetDraftOverview(c.Request().Context())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleGetDraftFile(c *echo.Context) error {
	path := c.QueryParam("path")
	if path == "" {
		path = "Caddyfile"
	}
	res, err := h.svc.GetDraftFile(c.Request().Context(), path)
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handlePreviewPatch(c *echo.Context) error {
	var req PreviewPatchRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": err.Error()})
	}
	res, err := h.svc.PreviewPatch(c.Request().Context(), req)
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleSaveDraft(c *echo.Context) error {
	var req SaveDraftRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": err.Error()})
	}
	sc := auth.GetSession(c)
	res, err := h.svc.SaveDraft(c.Request().Context(), req, sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleCreateSite(c *echo.Context) error {
	var req CreateSiteRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": err.Error()})
	}
	sc := auth.GetSession(c)
	res, err := h.svc.CreateOrDuplicateSite(c.Request().Context(), req, sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusCreated, res)
}

func (h *Handler) handleHostDirectories(c *echo.Context) error {
	if h.svc.cfg.HostAgent == nil {
		return respondErr(c, &APIError{HTTPStatus: 503, Code: "HOST_AGENT_UNAVAILABLE", Message: "Host agent is not configured"})
	}
	ctx, cancel := context.WithTimeout(c.Request().Context(), 5*time.Second)
	defer cancel()
	directories, err := h.svc.cfg.HostAgent.Directories(ctx, hostagent.Selection{
		Root: c.QueryParam("root"),
		Path: c.QueryParam("path"),
	})
	if err != nil {
		return respondErr(c, hostDirectoryError(err))
	}
	return c.JSON(http.StatusOK, directories)
}

func hostDirectoryError(err error) *APIError {
	var remote *hostagent.ResponseError
	if errors.As(err, &remote) {
		return &APIError{HTTPStatus: remote.Status, Code: "HOST_DIRECTORY_FAILED", Message: remote.Message}
	}
	return &APIError{HTTPStatus: 503, Code: "HOST_AGENT_UNAVAILABLE", Message: "Unable to connect to host agent"}
}

func (h *Handler) handleResetDraft(c *echo.Context) error {
	sc := auth.GetSession(c)
	res, err := h.svc.ResetDraft(c.Request().Context(), sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleValidateDraft(c *echo.Context) error {
	res, err := h.svc.ValidateDraft(c.Request().Context())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handlePublish(c *echo.Context) error {
	var req PublishRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": err.Error()})
	}
	sc := auth.GetSession(c)
	rev, err := h.svc.Publish(c.Request().Context(), req, sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, rev)
}

func (h *Handler) handleListRevisions(c *echo.Context) error {
	revs, err := h.svc.ListRevisions(c.Request().Context())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"revisions": revs})
}

func (h *Handler) handleGetRevision(c *echo.Context) error {
	revNum, err := strconv.Atoi(c.Param("rev"))
	if err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": "Invalid revision number"})
	}
	res, err := h.svc.GetRevisionDetail(c.Request().Context(), revNum)
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleRollback(c *echo.Context) error {
	revNum, err := strconv.Atoi(c.Param("rev"))
	if err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": "Invalid revision number"})
	}
	var req RollbackRequest
	_ = c.Bind(&req)
	sc := auth.GetSession(c)
	rev, err := h.svc.Rollback(c.Request().Context(), revNum, req, sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, rev)
}

func (h *Handler) handleSearchPlugins(c *echo.Context) error {
	q := c.QueryParam("q")
	refresh := c.QueryParam("refresh") == "true" || c.QueryParam("refresh") == "1"
	res, err := h.svc.SearchPlugins(c.Request().Context(), q, refresh)
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleStartBuild(c *echo.Context) error {
	var req StartBuildRequest
	if err := c.Bind(&req); err != nil {
		return c.JSON(http.StatusBadRequest, map[string]string{"message": err.Error()})
	}
	sc := auth.GetSession(c)
	task, err := h.svc.StartPluginBuild(c.Request().Context(), req, sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusAccepted, task)
}

func (h *Handler) handleListBinaries(c *echo.Context) error {
	bins, err := h.svc.ListBinaries(c.Request().Context())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"binaries": bins})
}

func (h *Handler) handleValidateBinary(c *echo.Context) error {
	binID := c.Param("binaryId")
	res, err := h.svc.ValidateCandidateBinary(c.Request().Context(), binID)
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleSwitchBinary(c *echo.Context) error {
	binID := c.Param("binaryId")
	var req struct {
		Confirm bool `json:"confirm"`
	}
	_ = c.Bind(&req)
	sc := auth.GetSession(c)
	task, err := h.svc.StartSwitchBinary(c.Request().Context(), binID, req.Confirm, sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusAccepted, task)
}

func (h *Handler) handleDeleteBinary(c *echo.Context) error {
	sc := auth.GetSession(c)
	res, err := h.svc.DeleteBinary(c.Request().Context(), c.Param("binaryId"), sc.Username, c.RealIP())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, res)
}

func (h *Handler) handleListTasks(c *echo.Context) error {
	tasks, err := h.svc.ListTasks(c.Request().Context())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"tasks": tasks})
}

func (h *Handler) handleGetTask(c *echo.Context) error {
	task, err := h.svc.GetTask(c.Request().Context(), c.Param("taskId"))
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, task)
}

func (h *Handler) handleRuntimeStatus(c *echo.Context) error {
	st, err := h.svc.RuntimeStatus(c.Request().Context())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, st)
}

func (h *Handler) handleListAuditLogs(c *echo.Context) error {
	logs, err := h.svc.ListAuditLogs(c.Request().Context())
	if err != nil {
		return respondErr(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"logs": logs})
}

func (h *Handler) handleSPA(c *echo.Context) error {
	reqPath := c.Request().URL.Path
	if strings.HasPrefix(reqPath, "/api/") {
		return c.JSON(http.StatusNotFound, map[string]string{"message": "API route not found"})
	}
	cleanBase := filepath.Clean(h.webDistDir)
	rel := strings.TrimPrefix(filepath.Clean(reqPath), "/")
	if rel != "" && rel != "." {
		candidate := filepath.Join(cleanBase, rel)
		if strings.HasPrefix(candidate, cleanBase+string(filepath.Separator)) {
			if st, err := os.Stat(candidate); err == nil && !st.IsDir() {
				return c.File(candidate)
			}
		}
	}
	indexFile := filepath.Join(cleanBase, "index.html")
	if _, err := os.Stat(indexFile); err == nil {
		return c.File(indexFile)
	}
	return c.String(http.StatusOK, "Caddy Panel API is running. Build web/dist to serve UI.")
}
