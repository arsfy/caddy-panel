package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/labstack/echo/v5"
	"github.com/labstack/echo/v5/middleware"

	"caddy-panel/internal/auth"
	"caddy-panel/internal/builder"
	"caddy-panel/internal/db"
	"caddy-panel/internal/hostagent"
	"caddy-panel/internal/lock"
	"caddy-panel/internal/panel"
	"caddy-panel/internal/registry"
	"caddy-panel/internal/supervisor"
)

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	// Utility flag: allow generating a bcrypt hash via `caddy-panel hash-password <pw>`
	if len(os.Args) >= 3 && os.Args[1] == "hash-password" {
		h, err := auth.HashPasswordBcrypt(os.Args[2])
		if err != nil {
			fmt.Fprintf(os.Stderr, "hash error: %v\n", err)
			os.Exit(1)
		}
		fmt.Println(h)
		return
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	dbPath := envOr("PANEL_DB_PATH", "/var/lib/caddy-panel/db/panel.db")
	store, err := db.Open(ctx, dbPath)
	if err != nil {
		logger.Error("failed to open sqlite database", "error", err)
		os.Exit(1)
	}
	defer store.Close()

	authMgr := auth.NewManager(store.Client, envOr("ADMIN_USERNAME", "admin"))
	secretPath := envOr("ADMIN_PASSWORD_HASH_FILE", "/run/secrets/admin_password_hash")
	if err := authMgr.BootstrapAdmin(ctx, secretPath, os.Getenv("ADMIN_PASSWORD_HASH")); err != nil {
		logger.Error("failed to bootstrap admin credentials", "error", err)
		os.Exit(1)
	}

	supSock := envOr("SUPERVISOR_SOCKET", "/run/caddy-supervisor/supervisor.sock")
	supClient := supervisor.NewClient(supSock)
	builderURL := envOr("BUILDER_API_URL", "http://builder:18091")
	builderClient := builder.NewClient(builderURL)
	regSvc := registry.NewService(store.Client, envOr("CADDY_PACKAGES_URL", registry.DefaultPackagesURL))
	var hostAgent *hostagent.Client
	if socket := os.Getenv("PANEL_HOST_AGENT_SOCKET"); socket != "" {
		hostAgent = hostagent.NewClient(socket)
	}

	svc := panel.NewService(panel.ServiceConfig{
		DB:            store.Client,
		Supervisor:    supClient,
		Builder:       builderClient,
		Registry:      regSvc,
		HostAgent:     hostAgent,
		OpLock:        lock.NewOperationLock(),
		SeedDir:       envOr("SEED_CONFIG_DIR", "/etc/caddy-seed"),
		BundledBinary: envOr("CADDY_BUNDLED_BINARY", "/opt/caddy-panel/base/caddy"),
		ManagedBinDir: envOr("CADDY_BINARIES_DIR", "/var/lib/caddy-panel/binaries"),
		ArtifactsDir:  envOr("BUILDER_ARTIFACTS_DIR", "/artifacts"),
		Logger:        logger,
	})

	if err := svc.Bootstrap(ctx); err != nil {
		logger.Error("failed to bootstrap panel workspace", "error", err)
		os.Exit(1)
	}

	e := echo.New()
	e.Logger = logger
	e.Use(middleware.RequestLogger())
	e.Use(middleware.Recover())

	webDist := envOr("PANEL_WEB_DIST", "/app/web/dist")
	handler := panel.NewHandler(svc, authMgr, webDist)
	handler.RegisterRoutes(e)

	listenAddr := envOr("PANEL_LISTEN_ADDR", ":18090")
	sc := echo.StartConfig{
		Address:         listenAddr,
		HideBanner:      true,
		GracefulTimeout: 10 * time.Second,
	}

	sigCtx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	logger.Info("starting Caddy Management Panel (Echo v5)", "listen", listenAddr, "webDist", webDist)
	if err := sc.Start(sigCtx, e); err != nil && err != http.ErrServerClosed {
		logger.Error("panel server stopped with error", "error", err)
		os.Exit(1)
	}
}
