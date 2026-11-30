package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"caddy-panel/internal/builder"
)

func envOr(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	w := builder.NewWorker(builder.WorkerConfig{
		CacheDir:     envOr("BUILDER_CACHE_DIR", "/cache"),
		ArtifactsDir: envOr("BUILDER_ARTIFACTS_DIR", "/artifacts"),
		XCaddyBin:    envOr("XCADDY_BIN", "xcaddy"),
		GoProxy:      os.Getenv("GOPROXY"),
		Logger:       logger,
	})
	listenAddr := envOr("BUILDER_LISTEN_ADDR", ":18091")

	srv := &http.Server{
		Addr:    listenAddr,
		Handler: builder.NewServer(w),
	}

	go func() {
		logger.Info("xcaddy builder worker listening", "addr", listenAddr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("builder server failed", "error", err)
			os.Exit(1)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
