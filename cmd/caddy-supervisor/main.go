package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"caddy-panel/internal/supervisor"
)

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	supervisorSock := envOr("SUPERVISOR_SOCKET", "/run/caddy-supervisor/supervisor.sock")
	if len(os.Args) == 2 && os.Args[1] == "healthcheck" {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		status, err := supervisor.NewClient(supervisorSock).Status(ctx)
		cancel()
		if err != nil || !status.Running || status.ActiveRevision == 0 {
			os.Exit(1)
		}
		return
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	cfg := supervisor.ManagerConfig{
		AdminSocketPath: envOr("CADDY_ADMIN_SOCKET", "/run/caddy/admin.sock"),
		StateDir:        envOr("CADDY_STATE_DIR", "/var/lib/caddy-panel/state"),
		SnapshotsDir:    envOr("CADDY_SNAPSHOTS_DIR", "/var/lib/caddy-panel/snapshots"),
		BinariesDir:     envOr("CADDY_BINARIES_DIR", "/var/lib/caddy-panel/binaries"),
		BundledBinary:   envOr("CADDY_BUNDLED_BINARY", "/opt/caddy-panel/base/caddy"),
		SeedDir:         envOr("CADDY_SEED_DIR", "/etc/caddy-seed"),
		Logger:          logger,
	}

	mgr := supervisor.NewManager(cfg)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	if err := mgr.Bootstrap(ctx); err != nil {
		logger.Error("bootstrap warning", "error", err)
	}

	srv := supervisor.NewServer(mgr, supervisorSock)
	if err := srv.Start(); err != nil {
		logger.Error("failed to start supervisor unix socket server", "error", err)
		os.Exit(1)
	}
	logger.Info("caddy-supervisor started", "supervisorSocket", supervisorSock, "adminSocket", cfg.AdminSocketPath)

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	sig := <-sigCh
	logger.Info("received signal, shutting down caddy-supervisor", "signal", sig.String())

	shutCtx, shutCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutCancel()
	_ = srv.Shutdown(shutCtx)
	_ = mgr.Shutdown(shutCtx)
}
